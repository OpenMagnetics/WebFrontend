<script setup>
import Header from '../components/Header.vue'
import Footer from '../components/Footer.vue'
import WizardHost from '../components/Wizards/WizardHost.vue'


</script>

<script>
export default {
    data() {
        return {
        }
    },
}
</script>

<template>
    <div class="d-flex flex-column min-vh-100" :style="$styleStore.main">
        <Header />
        <main role="main" class="main" :style="$styleStore.main">
            <WizardHost />
        </main>
        <Footer class="mt-auto"/>
    </div>
</template>

