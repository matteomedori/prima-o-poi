<script setup>
import { useActionSheet } from '@/composables/useActionSheet'

const { state, choose } = useActionSheet()

// "run" parte dentro il tocco stesso: su iPhone alcune azioni (es. aprire la scelta
// delle foto) sono permesse solo così, non dopo un await
function run(action) {
  action.run?.()
  choose(action.value)
}
</script>

<template>
  <Teleport to="body">
    <Transition name="backdrop">
      <div v-if="state.open" class="backdrop" @click="choose(null)" />
    </Transition>
    <Transition name="sheet">
      <div
        v-if="state.open"
        class="action-sheet"
        role="alertdialog"
        aria-modal="true"
        :aria-label="state.title || 'Conferma'"
      >
        <div class="panel">
          <div v-if="state.title || state.message" class="header">
            <p v-if="state.title" class="title">{{ state.title }}</p>
            <p v-if="state.message" class="message">{{ state.message }}</p>
          </div>
          <button
            v-for="action in state.actions"
            :key="action.label"
            type="button"
            class="action"
            :class="{ destructive: action.destructive }"
            @click="run(action)"
          >
            {{ action.label }}
          </button>
        </div>
        <button type="button" class="panel action cancel" @click="choose(null)">{{ state.cancelLabel }}</button>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.backdrop {
  position: fixed;
  inset: 0;
  z-index: 100;
  background: rgba(0, 0, 0, 0.4);
}

.action-sheet {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 101;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 0 calc(8px + var(--safe-right)) calc(8px + var(--safe-bottom)) calc(8px + var(--safe-left));
}

.panel {
  overflow: hidden;
  border-radius: 14px;
  background: var(--color-bar);
  -webkit-backdrop-filter: saturate(180%) blur(30px);
  backdrop-filter: saturate(180%) blur(30px);
}

.header {
  padding: 16px 16px 12px;
  text-align: center;
}

.title {
  font-size: var(--fs-small);
  font-weight: 600;
  color: var(--color-text-2);
}

.message {
  margin-top: 4px;
  font-size: var(--fs-small);
  color: var(--color-text-2);
}

.action {
  display: block;
  width: 100%;
  min-height: 56px;
  padding: 0 16px;
  border: 0;
  background: none;
  color: var(--color-accent);
  font-size: 20px;
  cursor: pointer;
}

/* separatori sottili tra le azioni */
.header + .action,
.action + .action {
  box-shadow: inset 0 0.5px 0 var(--color-separator);
}

.action:active {
  background: var(--color-pressed);
}

.action.destructive {
  color: var(--color-danger);
}

.cancel {
  font-weight: 600;
  background: var(--color-surface);
  box-shadow: none;
  -webkit-backdrop-filter: none;
  backdrop-filter: none;
}

.backdrop-enter-active,
.backdrop-leave-active {
  transition: opacity 0.3s ease;
}
.backdrop-enter-from,
.backdrop-leave-to {
  opacity: 0;
}

.sheet-enter-active {
  transition: transform 0.4s var(--ease-out);
}
.sheet-leave-active {
  transition: transform 0.25s ease-in;
}
.sheet-enter-from,
.sheet-leave-to {
  transform: translateY(110%);
}
</style>
