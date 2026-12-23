// Kirchhoff ⇆ OpenMagnetics magnetic-design handoff (cross-origin, no backend).
//
// The Kirchhoff converter designer (kirchhoff.openconverters.com) opens this app at
// /magnetic_tool?handoff=kirchhoff when a converter's magnetic needs designing. This bridge:
//   1. tells the Kirchhoff opener we're ready (postMessage 'ready'),
//   2. receives the MAS Inputs, loads them into the mas store, and routes to the magnetic adviser,
//   3. exposes sendMagneticToKirchhoff(mas) — the adviser UI calls it on the design the user picks,
//      posting the MAS magnetic back to the Kirchhoff tab to bind into the converter.
//
// It only ever talks to the opener that launched us, and only when ?handoff=kirchhoff is present, so
// a normal openmagnetics.com visit is unaffected. The opener must also be Kirchhoff: any site can open
// this app and post to it, and an accepted message replaces the open design and makes its sender the
// one the finished design is sent to (ABT #3868).
import { ref } from 'vue'
import { useMasStore } from '/src/stores/mas'
import { useTaskQueueStore } from '/src/stores/taskQueue'

// Reactive flag the adviser UI reads to show a "Send to Kirchhoff" button on each advised design.
export const kirchhoffHandoff = ref(null)   // { ref, origin } while a handoff is active, else null

const KIRCHHOFF_ORIGIN = 'https://kirchhoff.openconverters.com'
const isLocalHost = (hostname) => hostname === 'localhost' || hostname === '127.0.0.1'

// A Kirchhoff on this machine may only drive an OpenMagnetics on this machine (development and tests).
export function isKirchhoffOrigin(origin, ownHostname = window.location.hostname) {
  if (origin === KIRCHHOFF_ORIGIN) return true
  return isLocalHost(ownHostname) && /^https?:\/\//.test(origin) && isLocalHost(new URL(origin).hostname)
}

let opener = null
let handoffRef = null
let openerOrigin = null

// Attach the MKF-exported NGSPICE subcircuit (real winding Rdc + AC-resistance ladder + magnetizing
// L + leakage coupling) as magnetic.modelOutputs.spiceSubcircuit {text, reference} — the contract
// Kirchhoff's MKF_MODEL deck path renders (it hoists the .subckt and instantiates it with the
// winding terminals). Without it Kirchhoff can only simulate this magnetic as the ideal seed model:
// a designed magnetic carries no catalog datasheetInfo, so the DATASHEET path refuses it
// (no-fallbacks). The export runs in OUR wasm (MKF lives here, not in Kirchhoff); on failure the
// design is still posted minus its real model, the error is logged, and Kirchhoff surfaces the
// missing-subcircuit state explicitly instead of faking a model. Mutates + returns `mas`.
async function attachNgspiceSubcircuit(mas) {
  try {
    // NB the simulator token is 'NgSpice' — CircuitSimulatorInterface.h's from_json matches exact
    // strings ("SIMBA"/"NgSpice"/"LtSpice"/"NL5"/"PLECS"); 'NGSPICE' throws its generic
    // does-not-conform error.
    const text = await useTaskQueueStore().exportMagneticAsSubcircuit(mas.magnetic, 25, 'NgSpice', '')
    const m = /^\.subckt\s+(\S+)/im.exec(text)
    if (!m) throw new Error('exported subcircuit has no .subckt header')
    mas.magnetic.modelOutputs = { spiceSubcircuit: { text, reference: m[1] } }
  } catch (e) {
    console.error('Kirchhoff handoff: NGSPICE subcircuit export failed — posting the design without '
                  + 'its real model (Kirchhoff will offer only the ideal model for it).', e)
  }
  return mas
}

// MKF's CoilAdviser keeps designs whose coil failed its validity filters in the result list, marked
// by prefixing the reference (INVALID_COIL_REFERENCE_PREFIX in advisers/CoilAdviser.h) so the OM UI
// can show WHY a slot is empty. They are not buildable designs — never offer them to Kirchhoff.
export const INVALID_ADVISE_PREFIX = 'INVALID (failed validity filters): '
export const masIsBuildable = (mas) =>
  !(mas?.magnetic?.manufacturerInfo?.reference ?? '').startsWith(INVALID_ADVISE_PREFIX)
const adviseIsValid = (a) => masIsBuildable(a?.mas)

// Post the chosen design back to the Kirchhoff tab (interactive 'design' mode). `mas` is a full MAS
// (inputs + magnetic); Kirchhoff binds mas.magnetic into the converter component and re-simulates.
// ABT #260: refuses INVALID-marked (failed-validity-filter) designs — an unbuildable core+winding
// must never leave OM, in either handoff mode.
export async function sendMagneticToKirchhoff(mas) {
  if (!opener || !handoffRef) return false
  if (!masIsBuildable(mas)) {
    console.error('Kirchhoff handoff: refusing to send a design that failed MKF coil validity '
                  + 'filters (not buildable):', mas?.magnetic?.manufacturerInfo?.reference)
    return false
  }
  const payload = await attachNgspiceSubcircuit(JSON.parse(JSON.stringify(mas)))  // plain data — postMessage needs structured-cloneable
  opener.postMessage({ source: 'openmagnetics', type: 'magnetic', ref: handoffRef, mas: payload }, openerOrigin)
  return true
}

// 'advise' mode: post the WHOLE advise list back in one message — Kirchhoff renders it as a
// candidate table (like its TAS-DB parts) and binds the row the user picks there. Each advise gets
// its subcircuit attached so the picked design immediately renders as the real (MKF_MODEL) magnetic.
// `advises` are the adviser's result rows ({mas, scoringPerFilter, weightedTotalScoring, ...});
// invalid-marked rows are dropped and reported via droppedInvalid so Kirchhoff can say why the
// list is shorter (or empty) rather than silently shrinking it.
export async function sendMagneticListToKirchhoff(advises) {
  if (!opener || !handoffRef) return false
  const valid = advises.filter(adviseIsValid)
  const list = []
  for (const a of valid) {
    const mas = await attachNgspiceSubcircuit(JSON.parse(JSON.stringify(a.mas)))
    list.push({
      mas,
      scoringPerFilter: a.scoringPerFilter ? JSON.parse(JSON.stringify(a.scoringPerFilter)) : null,
      weightedTotalScoring: a.weightedTotalScoring ?? null,
    })
  }
  opener.postMessage({ source: 'openmagnetics', type: 'magnetics', ref: handoffRef, advises: list,
                       droppedInvalid: advises.length - valid.length }, openerOrigin)
  return true
}

export function installKirchhoffHandoff(router) {
  const params = new URLSearchParams(window.location.search)
  if (params.get('handoff') !== 'kirchhoff' || !window.opener) return
  opener = window.opener

  window.addEventListener('message', (ev) => {
    if (ev.data?.source !== 'kirchhoff' || ev.source !== opener) return
    if (!isKirchhoffOrigin(ev.origin)) {
      console.error(`Kirchhoff handoff: refused a message from ${ev.origin}, which is not Kirchhoff`)
      return
    }
    // One handoff per tab: a repeated answer to our repeated 'ready' must not reset the design again.
    if (ev.data.type === 'mas-inputs' && handoffRef == null) {
      const { ref: sentRef, inputs } = ev.data
      if (!sentRef || inputs?.designRequirements == null || !(inputs.operatingPoints?.length > 0)) {
        console.error('Kirchhoff handoff: refused inputs without a reference, design requirements or operating points; '
                      + 'the open design is kept')
        return
      }
      openerOrigin = ev.origin
      handoffRef = ev.data.ref
      const masStore = useMasStore()
      masStore.resetMas('power')            // seed a valid power MAS, then overlay Kirchhoff's inputs
      masStore.setInputs(ev.data.inputs)
      // mode 'design' (default): the user picks ONE design here and sends it back.
      // mode 'advise': the adviser auto-runs (it already does when kirchhoffActive) and, when the
      // advises land, MagneticAdviser posts the WHOLE list back + closes this tab — headless flow.
      kirchhoffHandoff.value = { ref: handoffRef, origin: openerOrigin, mode: ev.data.mode ?? 'design' }
      router.push(`${import.meta.env.BASE_URL}magnetic_tool`)   // → engine loader → magnetic adviser
    }
  })

  // Announce readiness so the opener sends the inputs. Retry briefly in case the opener's listener
  // isn't attached the instant we load.
  let tries = 0
  const announce = () => {
    opener.postMessage({ source: 'openmagnetics', type: 'ready' }, '*')
    if (++tries < 10 && !handoffRef) setTimeout(announce, 300)
  }
  announce()
}
