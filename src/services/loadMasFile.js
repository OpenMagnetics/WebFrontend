// Reads a MAS file the user picked and opens it as the working design: the header's "Load MAS" and the design
// flow's Specify stage ("From a part or file") both go through here. Every failure is thrown with a message for
// the user: a file that silently does nothing is indistinguishable from a broken app.
import { loadMasIntoApp, describeNonMasDocument } from './loadMasIntoApp'

function readText(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (event) => resolve(event.target.result);
        reader.onerror = () => reject(new Error(`The file ${file.name} could not be read`));
        reader.readAsText(file, 'UTF-8'); // ABT #2544: a MAS file is JSON, which is UTF-8
    });
}

/** `context`: { masStore, stateStore, userStore, taskQueueStore, router }; optional
 * `beforeReplace`, see loadMasIntoApp. */
export async function loadMasFile(file, context) {
    const text = await readText(file);
    let mas;
    try {
        mas = JSON.parse(text);
    } catch (error) {
        throw new Error('the file is not valid JSON.');
    }
    // Reject before touching any store: a file we cannot load must leave the current design (and its cloud
    // link) untouched.
    const notMas = describeNonMasDocument(mas);
    if (notMas != null) throw new Error(`This file is not a MAS design: ${notMas}`);
    // A file import is a new working design, not the linked cloud one: the load ends the link when it
    // replaces the open design.
    await loadMasIntoApp(mas, {
        masStore: context.masStore,
        stateStore: context.stateStore,
        userStore: context.userStore,
        taskQueueStore: context.taskQueueStore,
        router: context.router,
        route: context.router.currentRoute.value,
        beforeReplace: context.beforeReplace,
    });
}
