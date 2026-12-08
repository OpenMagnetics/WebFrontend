<script setup>
import AccountModal from '../User/AccountModal.vue'
</script>

<script>
// Signed-out state of the private common-mode choke catalogue: says why the
// catalogue is not shown and opens the same sign-in dialog as the header.
export default {
    props: {
        dataTestLabel: {
            type: String,
            default: '',
        },
        // What the catalogue is for on this page, e.g. "see" or "search".
        action: {
            type: String,
            default: 'see',
        },
    },
    data() {
        return {
            accountModalVisible: false,
        }
    },
}
</script>

<template>
    <div :data-cy="dataTestLabel + '-signed-out'" class="alert alert-info d-flex align-items-center gap-3 my-3">
        <i class="pi pi-lock"></i>
        <span class="flex-grow-1">
            The common-mode choke catalogue is available to signed-in users. Sign in (free) to {{ action }} it.
        </span>
        <button
            type="button"
            :data-cy="dataTestLabel + '-sign-in-button'"
            class="p-button p-button-primary p-button-sm"
            @click="accountModalVisible = true"
        >
            Sign in <i class="pi pi-user ml-1"></i>
        </button>
        <AccountModal v-model:visible="accountModalVisible"/>
    </div>
</template>
