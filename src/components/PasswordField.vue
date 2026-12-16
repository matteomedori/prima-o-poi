<script setup>
import { ref } from 'vue'

const model = defineModel({ type: String, default: '' })

defineProps({
  id: { type: String, default: undefined },
  label: { type: String, default: 'Password' },
  placeholder: { type: String, default: 'Password' },
  // "current-password" per l'accesso, "new-password" per registrazione e cambio:
  // così iPhone propone o genera la password dal portachiavi iCloud
  autocomplete: { type: String, default: 'current-password' },
  minlength: { type: Number, default: undefined },
})

const visible = ref(false)
</script>

<template>
  <div class="password-field">
    <input
      :id="id"
      v-model="model"
      class="row-input"
      :type="visible ? 'text' : 'password'"
      :autocomplete="autocomplete"
      :placeholder="placeholder"
      :aria-label="label"
      :minlength="minlength"
      autocapitalize="off"
      autocorrect="off"
      spellcheck="false"
    />
    <button
      type="button"
      class="toggle"
      :aria-label="visible ? 'Nascondi password' : 'Mostra password'"
      :aria-pressed="visible"
      @click="visible = !visible"
    >
      {{ visible ? 'Nascondi' : 'Mostra' }}
    </button>
  </div>
</template>

<style scoped>
.password-field {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.toggle {
  flex: none;
  min-width: 44px;
  min-height: 44px;
  padding: 0 4px;
  border: 0;
  background: none;
  color: var(--color-accent);
  font-size: 15px;
  font-weight: 600;
  cursor: pointer;
}
</style>
