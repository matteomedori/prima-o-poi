<script setup>
defineProps({
  name: { type: String, required: true },
  size: { type: [Number, String], default: 24 },
  strokeWidth: { type: [Number, String], default: 2 },
})

const PATHS = {
  heart: ['M12 20.5s-7.5-4.6-9.3-9.6A5 5 0 0 1 12 6.6a5 5 0 0 1 9.3 4.3C19.5 15.9 12 20.5 12 20.5z'],
  bag: ['M5 8h14l-1.2 12.1a1 1 0 0 1-1 .9H7.2a1 1 0 0 1-1-.9z', 'M9 10V6.5a3 3 0 0 1 6 0V10'],
  settings: [
    'M4 21v-7', 'M4 10V3', 'M12 21v-9', 'M12 8V3', 'M20 21v-5', 'M20 12V3',
    'M1.5 14h5', 'M9.5 8h5', 'M17.5 16h5',
  ],
  plus: ['M12 5v14', 'M5 12h14'],
  minus: ['M5 12h14'],
  back: ['M15 18l-6-6 6-6'],
  close: ['M6 6l12 12', 'M18 6L6 18'],
  check: ['M5 12.5l4.5 4.5L19 7'],
  search: ['M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14', 'M20.5 20.5L16 16'],
  sort: ['M7 4v16', 'M3 8l4-4 4 4', 'M17 20V4', 'M13 16l4 4 4-4'],
  camera: [
    'M4 7.5h3l1.8-2.5h6.4L17 7.5h3a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8.5a1 1 0 0 1 1-1z',
    'M12 10a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0-7',
  ],
  pencil: ['M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4z', 'M14.5 5.5l3 3'],
  trash: ['M3.5 6h17', 'M9 6V4h6v2', 'M18.5 6l-.9 13.1a1 1 0 0 1-1 .9H7.4a1 1 0 0 1-1-.9L5.5 6', 'M10 10.5v6', 'M14 10.5v6'],
  restore: ['M9 14L4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 0 11H11'],
  external: ['M14 4h6v6', 'M20 4L10.5 13.5', 'M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5'],
  upload: ['M12 15V3', 'M7 8l5-5 5 5', 'M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4'],
  download: ['M12 3v12', 'M7 10l5 5 5-5', 'M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4'],
  share: ['M12 3v12', 'M7 8l5-5 5 5', 'M8 11H6a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-2'],
  users: [
    'M9 11a4 4 0 1 0 0-8a4 4 0 1 0 0 8',
    'M2 21v-1a6 6 0 0 1 6-6h2a6 6 0 0 1 6 6v1',
    'M16 3.3a4 4 0 0 1 0 7.4',
    'M19 14.2a6 6 0 0 1 3 5.2V21',
  ],
  userPlus: [
    'M9 11a4 4 0 1 0 0-8a4 4 0 1 0 0 8',
    'M2 21v-1a6 6 0 0 1 6-6h2a6 6 0 0 1 6 6v1',
    'M19 8v6',
    'M16 11h6',
  ],
  lock: ['M6 11h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1z', 'M8 11V7a4 4 0 0 1 8 0v4'],
  more: ['M5 12h.01', 'M12 12h.01', 'M19 12h.01'],
  link: [
    'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7',
    'M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7',
  ],
  chevron: ['M9 6l6 6-6 6'],
  gift: [
    'M4 11h16v8.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19.5z',
    'M3 7.5a.5.5 0 0 1 .5-.5h17a.5.5 0 0 1 .5.5V11H3z',
    'M12 7v14',
    'M12 7S10.6 3 8.2 3a2 2 0 0 0 0 4',
    'M12 7s1.4-4 3.8-4a2 2 0 0 1 0 4',
  ],
}
</script>

<template>
  <svg
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    :stroke-width="strokeWidth"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path v-for="d in PATHS[name]" :key="d" :d="d" />
  </svg>
</template>
