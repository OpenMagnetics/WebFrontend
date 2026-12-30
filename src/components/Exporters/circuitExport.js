import { deepCopy, download } from 'WebSharedComponents/assets/js/utils.js'
import { describeFailure } from 'WebSharedComponents/assets/js/noticeText.js'

/** `name` with only the characters circuit simulators take in a model's name. */
function modelName(name) {
    return name.replaceAll(" ", "_").replaceAll("-", "_").replaceAll(".", "_").replaceAll(",", "_").replaceAll(":", "_").replaceAll("___", "_").replaceAll("__", "_");
}

/**
 * What the circuit exporters share: the button is busy until the file is produced (ABT #2582), and an export the
 * engine refuses downloads nothing and says why under the button (ABT #3257).
 */
export const circuitExport = {
    data() {
        return { exported: false, exportError: '', exportErrorDetail: null };
    },
    methods: {
        /** The part's reference, or the core's name for a design changed away from its catalogue part. */
        circuitName() {
            const name = this.magnetic.manufacturerInfo?.reference ?? this.magnetic.core?.name;
            if (typeof name !== 'string' || name.trim() === '') {
                throw new Error('this design has neither a manufacturer reference nor a core name to save it under');
            }
            return name;
        },
        /** The magnetic to export and its file name, both under the name the model carries inside the file. */
        circuitMagnetic() {
            const magnetic = deepCopy(this.magnetic);
            const fileName = modelName(this.circuitName());
            if (magnetic.manufacturerInfo?.reference != null) magnetic.manufacturerInfo.reference = fileName;
            return { magnetic, fileName };
        },
        /** `produce` answers { content, fileName, type }. */
        async exportCircuit(produce) {
            this.exportError = '';
            this.exportErrorDetail = null;
            this.exported = true;
            try {
                const { content, fileName, type } = await produce();
                download(new Blob([content], { type }), fileName, type);
            } catch (error) {
                const { message, detail } = describeFailure(error);
                this.exportError = message;
                this.exportErrorDetail = detail;
                console.error(error);
            } finally {
                this.exported = false;
            }
        },
    },
};
