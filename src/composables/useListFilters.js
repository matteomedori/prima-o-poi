import { ref } from 'vue'

// Filtri della lista a livello di modulo: restano impostati
// quando si apre un dettaglio e si torna indietro.
const search = ref('')
const category = ref('')
const sort = ref('data')

export function useListFilters() {
  return { search, category, sort }
}
