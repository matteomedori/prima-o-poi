<script setup>
import { ref } from 'vue'
import AppIcon from './AppIcon.vue'

const model = defineModel({ type: String, default: '' })
defineProps({ placeholder: { type: String, default: 'Cerca' } })
const input = ref(null)

function clear() {
  model.value = ''
  input.value?.focus()
}
</script>

<template>
  <div class="search-field">
    <AppIcon name="search" :size="18" class="icon" />
    <input
      ref="input"
      v-model="model"
      type="search"
      :placeholder="placeholder"
      :aria-label="placeholder"
      enterkeyhint="search"
      autocomplete="off"
      autocapitalize="off"
      autocorrect="off"
      spellcheck="false"
    />
    <button v-if="model" type="button" class="clear" aria-label="Svuota ricerca" @click="clear">
      <span class="clear-circle"><AppIcon name="close" :size="10" :stroke-width="3" /></span>
    </button>
  </div>
</template>

<style scoped>
.search-field {
  position: relative;
  flex: 1;
  display: flex;
  align-items: center;
  min-width: 0;
  height: 44px;
  border-radius: var(--radius-control);
  background: var(--color-fill);
}

.icon {
  position: absolute;
  left: 12px;
  color: var(--color-text-2);
  pointer-events: none;
}

input {
  flex: 1;
  min-width: 0;
  height: 100%;
  padding: 0 4px 0 36px;
  border: 0;
  background: none;
  color: var(--color-text);
  font-size: var(--fs-body);
  outline: none;
  -webkit-appearance: none;
  appearance: none;
}

.clear {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  padding: 0;
  border: 0;
  background: none;
  cursor: pointer;
}

.clear-circle {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--color-text-3);
  color: var(--color-bg);
}
</style>
