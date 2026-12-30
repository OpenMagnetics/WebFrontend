<script setup>
/** Under an exporter's button: the file that was not downloaded and why; the engine's own report is the tooltip. */
defineProps({
    message: { type: String, required: true },
    detail: { type: String, default: null },
    dataTestLabel: { type: String, default: '' },
})
</script>

<template>
    <p v-if="message" v-tooltip="detail" :data-cy="dataTestLabel + '-export-error'" class="text-danger small mt-2 mb-0">
        The file was not downloaded: {{ message }}
    </p>
</template>
