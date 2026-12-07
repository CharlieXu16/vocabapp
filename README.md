# VocabApp

A personal reading + vocabulary app (French, Italian, English) that runs as a PWA.
Open the site on an iPad in Safari → Share → Add to Home Screen.

- Data stays on the device (IndexedDB) and syncs to the owner's own Supabase project.
- AI features use the owner's own Anthropic API key, entered in Settings and kept only on the device.
- `setup/supabase.sql` creates the sync table and private storage bucket.

## Data credits

- Dictionary data under `data/` is derived from Wiktionary (via kaikki.org / wiktextract),
  licensed CC BY-SA 4.0. https://creativecommons.org/licenses/by-sa/4.0/
- Example sentences in `data/*/ex/` come from Tatoeba (https://tatoeba.org), licensed CC BY 2.0 FR.
- Level lists: FLELex (FR), CEFR-J and Octanove (EN), wordfreq ranks (IT).
