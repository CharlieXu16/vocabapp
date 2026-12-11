// Interface language: English is written in the code; French and Italian are swapped in on screen.
// Only whole labels are replaced (exact text of a node, or each part around " · "), and never inside book text,
// example sentences, dictionary entries or text fields.
const UI = {
  fr: {
    'Learn': 'Apprendre', 'Review': 'Réviser', 'Read': 'Lire', 'Library': 'Bibliothèque', 'Words': 'Mots', 'Home': 'Accueil',
    'STUDY': 'ÉTUDIER', 'SURE': 'ACQUIS', 'Sure': 'Acquis', 'Studying': 'En cours', 'Known': 'Acquis', 'Study': 'Étudier', 'NEW': 'NOUVEAU', 'SHOW': 'VOIR',
    'Forgot': 'Oublié', 'Unsure': 'Hésitant', 'Got it': 'Retenu', 'Again': 'Encore',
    'Today': 'Aujourd’hui', 'One sentence': 'Une phrase', 'Switch': 'Changer', 'Playback': 'Lecture', 'Continuous': 'En continu', 'This sentence': 'Cette phrase', 'Seconds': 'Secondes', 'Back / forward buttons': 'Boutons retour / avance', 'Undo handwriting': 'Annuler le trait', 'Typing': 'Saisie au clavier', 'Page turn sound': 'Bruit de page', 'Reading': 'Lecture', 'Sections': 'Sections', 'Section title': 'Titre de la section', 'New section': 'Nouvelle section', 'Bookmark this page': 'Marquer cette page', 'Write in notebook': 'Écrire dans le carnet', 'Open notebook': 'Ouvrir le carnet', 'Notebook': 'Carnet', 'New page': 'Nouvelle page', 'Notebook side': 'Côté du carnet', 'New page for each chapter': 'Nouvelle page à chaque chapitre', 'Swap sides': 'Changer de côté', 'Post-it colour': 'Couleur du post-it', 'Fixed colour': 'Couleur fixe', 'Random each time': 'Au hasard', 'When I turn the page': 'Quand je tourne la page', 'Stop': 'Arrêter', 'Keep reading': 'Continuer', 'Read this page': 'Lire cette page', 'AI split': 'Découpage IA', 'Split': 'Découper', 'Favourites': 'Favoris', 'Voice cache': 'Cache des voix', 'Saved voice clips': 'Extraits enregistrés', 'Clear': 'Effacer', 'Clear voice cache?': 'Effacer le cache des voix ?', 'Manual': 'Manuel', 'No favourites yet': 'Aucun favori', 'Favourite': 'Favori', 'Words': 'Mots', 'Time': 'Temps', 'Home': 'Accueil', 'Home order': 'Ordre de l’accueil', 'Time charts': 'Graphiques de temps', 'Shelf rows': 'Rangées', 'Shelf order': 'Ordre des étagères', 'Time today': 'Temps aujourd’hui', 'This week': 'Cette semaine', 'Weekly': 'Par semaine',
    'Cancel': 'Annuler', 'Done': 'Terminé', 'Delete': 'Supprimer', 'Save': 'Enregistrer', 'Remove': 'Retirer', 'Close': 'Fermer', 'Open': 'Ouvrir',
    'Continue': 'Continuer', 'Continue reading': 'Continuer la lecture', 'Reset': 'Réinitialiser', 'Retry': 'Réessayer', 'Rename': 'Renommer', 'Renamed': 'Renommé',
    'Replace': 'Remplacer', 'Restore': 'Restaurer', 'Copy': 'Copier', 'Copied': 'Copié', 'Paste': 'Coller', 'Export': 'Exporter', 'Import': 'Importer',
    'Load': 'Charger', 'Test': 'Tester', 'Generate': 'Générer', 'Search': 'Rechercher', 'Select all': 'Tout sélectionner', 'Undo': 'Annuler', 'Back': 'Retour', 'More': 'Plus',
    'All': 'Tout', 'Less': 'Moins', 'Upload': 'Choisir', 'Link': 'Lien', 'Play': 'Lire', 'Pause': 'Pause',
    'Settings': 'Réglages', 'General': 'Général', 'Word page': 'Page du mot', 'Audio': 'Audio', 'Dictionaries': 'Dictionnaires', 'AI': 'IA', 'Account & data': 'Compte et données',
    'Account': 'Compte', 'Appearance': 'Apparence', 'Languages': 'Langues', 'Language': 'Langue', 'Interface language': 'Langue de l’interface', 'Learning language': 'Langue étudiée',
    'Theme': 'Thème', 'Day': 'Jour', 'Night': 'Nuit', 'Auto': 'Auto', 'Follow system': 'Comme le système', 'Day mode': 'Mode jour', 'Night mode': 'Mode nuit',
    'Page colour': 'Couleur de page', 'White': 'Blanc', 'Paper': 'Papier', 'Light grey': 'Gris clair', 'Chinese font': 'Police chinoise', 'Chinese font set': 'Police chinoise enregistrée',
    'Layout': 'Disposition', 'Reset layout': 'Disposition par défaut', 'Examples': 'Exemples', 'Example sentences': 'Phrases d’exemple', 'Examples shown': 'Exemples affichés',
    'Poem lines': 'Vers de poèmes', 'English translation': 'Traduction anglaise', 'Chinese translation': 'Traduction chinoise', 'Phrases': 'Expressions',
    'Dictionary': 'Dictionnaire', 'Conjugation': 'Conjugaison', 'Irregular verb': 'Verbe irrégulier', 'Look-alike words': 'Mots semblables', 'Look-alike': 'Semblables', 'Word parts': 'Éléments du mot',
    'Related words': 'Mots apparentés', 'Etymology': 'Étymologie', 'Memory · AI': 'Mémoire · IA', 'Memory · roots': 'Mémoire · racines', 'Family · affixes': 'Famille · affixes',
    'Past participle': 'Participe passé', 'Past': 'Passé',
    'Auto-play': 'Lecture auto', 'Sentences': 'Phrases', 'Word': 'Mot', 'Device voice': 'Voix de l’appareil', 'AI voice': 'Voix IA', 'AI voice style': 'Style de la voix IA',
    'Speed': 'Vitesse', 'Voices': 'Voix', 'Play word': 'Écouter le mot', 'Read aloud': 'Lecture à voix haute',
    'Other dictionaries': 'Autres dictionnaires', 'English dictionary': 'Dictionnaire anglais', 'Chinese dictionary': 'Dictionnaire chinois', 'Built in': 'Intégré', 'Drag to reorder': 'Glisser pour ordonner',
    'Provider': 'Fournisseur', 'Address': 'Adresse', 'API key': 'Clé API', 'Model': 'Modèle', 'Memory prompt': 'Consigne mémoire', 'Translate prompt': 'Consigne de traduction',
    'Hint language': 'Langue des aides', 'Word’s language': 'Langue du mot', 'Prompt reset': 'Consigne réinitialisée', 'Key saved on this device': 'Clé enregistrée sur cet appareil',
    'Cloud sync': 'Synchronisation', 'Sync now': 'Synchroniser', 'Syncing…': 'Synchronisation…', 'Sign in': 'Se connecter', 'Sign out': 'Se déconnecter', 'Email': 'E-mail', 'Password': 'Mot de passe',
    'Not set up': 'Non configuré', 'Offline': 'Hors ligne', 'Backup': 'Sauvegarde', 'Full backup': 'Sauvegarde complète', 'Words only': 'Mots seulement', 'Save file': 'Enregistrer le fichier',
    'Reviews per day': 'Révisions par jour', 'Word lists include': 'Les listes incluent',
    'Book': 'Livre', 'Books': 'Livres', 'Notes': 'Notes', 'Note': 'Note', 'Comments': 'Commentaires', 'Comment': 'Commenter', 'Highlights': 'Surlignages', 'Highlight': 'Surligner',
    'Handwriting': 'Écriture', 'Post-its': 'Post-it', 'Post-it': 'Post-it', 'Add post-it': 'Ajouter un post-it', 'Bookmarks': 'Signets', 'Bookmarked': 'Signet ajouté', 'Bookmark removed': 'Signet retiré',
    'Bookmark this page': 'Marquer cette page', 'Original': 'Original', 'Reference': 'Référence', 'Reference book': 'Livre de référence', 'Reference chapter': 'Chapitre de référence',
    'Match chapters': 'Associer les chapitres', 'Names': 'Noms', 'Name': 'Nom', 'Is a name': 'Est un nom', 'Add a name': 'Ajouter un nom',
    'Chapters': 'Chapitres', 'Chapter': 'Chapitre', 'All chapters': 'Tous les chapitres', 'Split chapters': 'Découper les chapitres', 'Split chapters…': 'Découper les chapitres…',
    'Auto-detect': 'Détection auto', 'Chapter title': 'Titre du chapitre', 'Delete chapter': 'Supprimer le chapitre', 'Delete chapter?': 'Supprimer ce chapitre ?', 'Chapter deleted': 'Chapitre supprimé',
    'A book needs one chapter': 'Un livre garde au moins un chapitre', 'Title': 'Titre', 'Author': 'Auteur', 'Cover': 'Couverture', 'Add cover': 'Ajouter une couverture', 'Change cover': 'Changer la couverture',
    'Delete book': 'Supprimer le livre', 'Delete book?': 'Supprimer ce livre ?', 'Book deleted': 'Livre supprimé', 'Your studied and sure words stay.': 'Vos mots étudiés et acquis restent.',
    'Move to Library': 'Vers la bibliothèque', 'Move to Florilège': 'Vers le Florilège', 'No books yet': 'Aucun livre', 'Start learning': 'Commencer', 'Mark done': 'Marquer terminé',
    'Mark all Sure': 'Tout marquer acquis', 'All Sure': 'Tout acquis', 'Toggle Sure': 'Acquis / en cours', 'Off-list': 'Hors liste', 'Seen': 'Vus', 'Due today': 'À revoir aujourd’hui', 'Nothing due': 'Rien à revoir',
    'Look up': 'Chercher', 'Look up a word': 'Chercher un mot', 'Translate': 'Traduire', 'Nothing found': 'Aucun résultat',
    'Reading settings': 'Réglages de lecture', 'Size': 'Taille', 'Font': 'Police', 'Background': 'Fond', 'Line spacing': 'Interligne', 'Tight': 'Serré', 'Normal': 'Normal', 'Loose': 'Aéré',
    'Level highlights': 'Couleurs de niveau', 'Page turn': 'Tourner la page', 'Slide': 'Glisser', 'Instant': 'Immédiat', 'Full screen': 'Plein écran', 'Erase': 'Gommer', 'Ink': 'Encre',
    'Next page': 'Page suivante', 'Previous page': 'Page précédente', 'Next sentence': 'Phrase suivante', 'Previous sentence': 'Phrase précédente',
    'Keep handwriting?': 'Garder l’écriture ?', 'Discard all': 'Tout effacer', 'Keep notes': 'Garder les notes', 'Delete notes': 'Supprimer les notes', 'Delete note': 'Supprimer la note',
    'Delete this note?': 'Supprimer cette note ?', 'Delete this handwriting?': 'Supprimer cette écriture ?', 'Delete this post-it?': 'Supprimer ce post-it ?', 'Delete post-it': 'Supprimer le post-it',
    'Notes on the reference book': 'Notes sur le livre de référence', 'Old reference': 'Ancienne référence', 'Back to book': 'Retour au livre',
    'Loading…': 'Chargement…', 'Saving…': 'Enregistrement…', 'Loading chapters…': 'Chargement des chapitres…', 'Analysing words…': 'Analyse des mots…', 'Reading EPUB…': 'Lecture de l’EPUB…',
    'Preparing…': 'Préparation…', 'Connecting…': 'Connexion…', 'Saving cover…': 'Couverture…', 'Read mode': 'Lecture', 'Poem': 'Poème', 'Source': 'Source',
    'Untitled': 'Sans titre', 'By chapter': 'Par chapitre', 'By section': 'Par section', 'Section': 'Section', 'Split sections': 'Découper les sections', 'Sections': 'Sections', 'Edit sections': 'Modifier les sections', 'Section title': 'Titre de la section', 'No sections': 'Aucune section', 'Learning': 'Apprentissage', 'Due': 'À revoir', 'Previous': 'Précédent', 'Next': 'Suivant',
  },
  it: {
    'Learn': 'Impara', 'Review': 'Ripassa', 'Read': 'Leggi', 'Library': 'Biblioteca', 'Words': 'Parole', 'Home': 'Home',
    'STUDY': 'STUDIA', 'SURE': 'SO GIÀ', 'Sure': 'Già note', 'Studying': 'In studio', 'Known': 'Già note', 'Study': 'Studia', 'NEW': 'NUOVA', 'SHOW': 'MOSTRA',
    'Forgot': 'Dimenticata', 'Unsure': 'Incerta', 'Got it': 'Ricordata', 'Again': 'Ancora',
    'Today': 'Oggi', 'One sentence': 'Una frase', 'Switch': 'Cambia', 'Playback': 'Riproduzione', 'Continuous': 'Continua', 'This sentence': 'Questa frase', 'Seconds': 'Secondi', 'Back / forward buttons': 'Pulsanti indietro / avanti', 'Undo handwriting': 'Annulla tratto', 'Typing': 'Scrittura da tastiera', 'Page turn sound': 'Suono della pagina', 'Reading': 'Lettura', 'Sections': 'Sezioni', 'Section title': 'Titolo della sezione', 'New section': 'Nuova sezione', 'Bookmark this page': 'Segna questa pagina', 'Write in notebook': 'Scrivi nel quaderno', 'Open notebook': 'Apri il quaderno', 'Notebook': 'Quaderno', 'New page': 'Nuova pagina', 'Notebook side': 'Lato del quaderno', 'New page for each chapter': 'Nuova pagina a ogni capitolo', 'Swap sides': 'Cambia lato', 'Post-it colour': 'Colore del post-it', 'Fixed colour': 'Colore fisso', 'Random each time': 'A caso', 'When I turn the page': 'Quando giro pagina', 'Stop': 'Ferma', 'Keep reading': 'Continua', 'Read this page': 'Leggi questa pagina', 'AI split': 'Divisione IA', 'Split': 'Dividi', 'Favourites': 'Preferiti', 'Voice cache': 'Cache delle voci', 'Saved voice clips': 'Clip salvate', 'Clear': 'Cancella', 'Clear voice cache?': 'Cancellare la cache delle voci?', 'Manual': 'Manuale', 'No favourites yet': 'Nessun preferito', 'Favourite': 'Preferito', 'Words': 'Parole', 'Time': 'Tempo', 'Home': 'Home', 'Home order': 'Ordine della home', 'Time charts': 'Grafici del tempo', 'Shelf rows': 'Righe', 'Shelf order': 'Ordine degli scaffali', 'Time today': 'Tempo oggi', 'This week': 'Questa settimana', 'Weekly': 'Per settimana',
    'Cancel': 'Annulla', 'Done': 'Fatto', 'Delete': 'Elimina', 'Save': 'Salva', 'Remove': 'Rimuovi', 'Close': 'Chiudi', 'Open': 'Apri',
    'Continue': 'Continua', 'Continue reading': 'Continua a leggere', 'Reset': 'Ripristina', 'Retry': 'Riprova', 'Rename': 'Rinomina', 'Renamed': 'Rinominato',
    'Replace': 'Sostituisci', 'Restore': 'Ripristina', 'Copy': 'Copia', 'Copied': 'Copiato', 'Paste': 'Incolla', 'Export': 'Esporta', 'Import': 'Importa',
    'Load': 'Carica', 'Test': 'Prova', 'Generate': 'Genera', 'Search': 'Cerca', 'Select all': 'Seleziona tutto', 'Undo': 'Annulla', 'Back': 'Indietro', 'More': 'Altro',
    'All': 'Tutto', 'Less': 'Meno', 'Upload': 'Scegli', 'Link': 'Link', 'Play': 'Ascolta', 'Pause': 'Pausa',
    'Settings': 'Impostazioni', 'General': 'Generale', 'Word page': 'Pagina parola', 'Audio': 'Audio', 'Dictionaries': 'Dizionari', 'AI': 'IA', 'Account & data': 'Account e dati',
    'Account': 'Account', 'Appearance': 'Aspetto', 'Languages': 'Lingue', 'Language': 'Lingua', 'Interface language': 'Lingua dell’interfaccia', 'Learning language': 'Lingua di studio',
    'Theme': 'Tema', 'Day': 'Giorno', 'Night': 'Notte', 'Auto': 'Auto', 'Follow system': 'Come il sistema', 'Day mode': 'Modalità giorno', 'Night mode': 'Modalità notte',
    'Page colour': 'Colore pagina', 'White': 'Bianco', 'Paper': 'Carta', 'Light grey': 'Grigio chiaro', 'Chinese font': 'Font cinese', 'Chinese font set': 'Font cinese salvato',
    'Layout': 'Disposizione', 'Reset layout': 'Disposizione predefinita', 'Examples': 'Esempi', 'Example sentences': 'Frasi d’esempio', 'Examples shown': 'Esempi mostrati',
    'Poem lines': 'Versi', 'English translation': 'Traduzione inglese', 'Chinese translation': 'Traduzione cinese', 'Phrases': 'Espressioni',
    'Dictionary': 'Dizionario', 'Conjugation': 'Coniugazione', 'Irregular verb': 'Verbo irregolare', 'Look-alike words': 'Parole simili', 'Look-alike': 'Simili', 'Word parts': 'Parti della parola',
    'Related words': 'Parole correlate', 'Etymology': 'Etimologia', 'Memory · AI': 'Memoria · IA', 'Memory · roots': 'Memoria · radici', 'Family · affixes': 'Famiglia · affissi',
    'Past participle': 'Participio passato', 'Past': 'Passato',
    'Auto-play': 'Riproduzione auto', 'Sentences': 'Frasi', 'Word': 'Parola', 'Device voice': 'Voce del dispositivo', 'AI voice': 'Voce IA', 'AI voice style': 'Stile della voce IA',
    'Speed': 'Velocità', 'Voices': 'Voci', 'Play word': 'Ascolta la parola', 'Read aloud': 'Lettura ad alta voce',
    'Other dictionaries': 'Altri dizionari', 'English dictionary': 'Dizionario inglese', 'Chinese dictionary': 'Dizionario cinese', 'Built in': 'Integrato', 'Drag to reorder': 'Trascina per ordinare',
    'Provider': 'Fornitore', 'Address': 'Indirizzo', 'API key': 'Chiave API', 'Model': 'Modello', 'Memory prompt': 'Prompt memoria', 'Translate prompt': 'Prompt traduzione',
    'Hint language': 'Lingua degli aiuti', 'Word’s language': 'Lingua della parola', 'Prompt reset': 'Prompt ripristinato', 'Key saved on this device': 'Chiave salvata su questo dispositivo',
    'Cloud sync': 'Sincronizzazione', 'Sync now': 'Sincronizza', 'Syncing…': 'Sincronizzazione…', 'Sign in': 'Accedi', 'Sign out': 'Esci', 'Email': 'Email', 'Password': 'Password',
    'Not set up': 'Non configurato', 'Offline': 'Offline', 'Backup': 'Backup', 'Full backup': 'Backup completo', 'Words only': 'Solo parole', 'Save file': 'Salva file',
    'Reviews per day': 'Ripassi al giorno', 'Word lists include': 'Le liste includono',
    'Book': 'Libro', 'Books': 'Libri', 'Notes': 'Note', 'Note': 'Nota', 'Comments': 'Commenti', 'Comment': 'Commenta', 'Highlights': 'Evidenziazioni', 'Highlight': 'Evidenzia',
    'Handwriting': 'Scrittura a mano', 'Post-its': 'Post-it', 'Post-it': 'Post-it', 'Add post-it': 'Aggiungi post-it', 'Bookmarks': 'Segnalibri', 'Bookmarked': 'Segnalibro aggiunto', 'Bookmark removed': 'Segnalibro rimosso',
    'Bookmark this page': 'Segna questa pagina', 'Original': 'Originale', 'Reference': 'Riferimento', 'Reference book': 'Libro di riferimento', 'Reference chapter': 'Capitolo di riferimento',
    'Match chapters': 'Abbina i capitoli', 'Names': 'Nomi', 'Name': 'Nome', 'Is a name': 'È un nome', 'Add a name': 'Aggiungi un nome',
    'Chapters': 'Capitoli', 'Chapter': 'Capitolo', 'All chapters': 'Tutti i capitoli', 'Split chapters': 'Dividi i capitoli', 'Split chapters…': 'Dividi i capitoli…',
    'Auto-detect': 'Rileva', 'Chapter title': 'Titolo del capitolo', 'Delete chapter': 'Elimina capitolo', 'Delete chapter?': 'Eliminare il capitolo?', 'Chapter deleted': 'Capitolo eliminato',
    'A book needs one chapter': 'Un libro deve avere almeno un capitolo', 'Title': 'Titolo', 'Author': 'Autore', 'Cover': 'Copertina', 'Add cover': 'Aggiungi copertina', 'Change cover': 'Cambia copertina',
    'Delete book': 'Elimina libro', 'Delete book?': 'Eliminare il libro?', 'Book deleted': 'Libro eliminato', 'Your studied and sure words stay.': 'Le parole studiate e già note restano.',
    'Move to Library': 'Sposta in Biblioteca', 'Move to Florilège': 'Sposta nel Florilège', 'No books yet': 'Nessun libro', 'Start learning': 'Inizia', 'Mark done': 'Segna come fatto',
    'Mark all Sure': 'Segna tutte note', 'All Sure': 'Tutte note', 'Toggle Sure': 'Nota / in studio', 'Off-list': 'Fuori lista', 'Seen': 'Viste', 'Due today': 'Da ripassare oggi', 'Nothing due': 'Niente da ripassare',
    'Look up': 'Cerca', 'Look up a word': 'Cerca una parola', 'Translate': 'Traduci', 'Nothing found': 'Nessun risultato',
    'Reading settings': 'Impostazioni di lettura', 'Size': 'Dimensione', 'Font': 'Carattere', 'Background': 'Sfondo', 'Line spacing': 'Interlinea', 'Tight': 'Stretta', 'Normal': 'Normale', 'Loose': 'Ampia',
    'Level highlights': 'Colori dei livelli', 'Page turn': 'Voltapagina', 'Slide': 'Scorri', 'Instant': 'Immediato', 'Full screen': 'Schermo intero', 'Erase': 'Cancella', 'Ink': 'Inchiostro',
    'Next page': 'Pagina successiva', 'Previous page': 'Pagina precedente', 'Next sentence': 'Frase successiva', 'Previous sentence': 'Frase precedente',
    'Keep handwriting?': 'Tenere la scrittura?', 'Discard all': 'Scarta tutto', 'Keep notes': 'Tieni le note', 'Delete notes': 'Elimina le note', 'Delete note': 'Elimina nota',
    'Delete this note?': 'Eliminare questa nota?', 'Delete this handwriting?': 'Eliminare questa scrittura?', 'Delete this post-it?': 'Eliminare questo post-it?', 'Delete post-it': 'Elimina post-it',
    'Notes on the reference book': 'Note sul libro di riferimento', 'Old reference': 'Vecchio riferimento', 'Back to book': 'Torna al libro',
    'Loading…': 'Caricamento…', 'Saving…': 'Salvataggio…', 'Loading chapters…': 'Caricamento capitoli…', 'Analysing words…': 'Analisi delle parole…', 'Reading EPUB…': 'Lettura EPUB…',
    'Preparing…': 'Preparazione…', 'Connecting…': 'Connessione…', 'Saving cover…': 'Copertina…', 'Read mode': 'Lettura', 'Poem': 'Poesia', 'Source': 'Fonte',
    'Untitled': 'Senza titolo', 'By chapter': 'Per capitolo', 'By section': 'Per sezione', 'Section': 'Sezione', 'Split sections': 'Dividi le sezioni', 'Sections': 'Sezioni', 'Edit sections': 'Modifica sezioni', 'Section title': 'Titolo della sezione', 'No sections': 'Nessuna sezione', 'Learning': 'Apprendimento', 'Due': 'Da ripassare', 'Previous': 'Precedente', 'Next': 'Successivo',
  },
};
const PATTERNS = {
  fr: [[/^(\d+) \/ (\d+) chapters$/, '$1 / $2 chapitres'], [/^All · (\d+)$/, 'Tout · $1'], [/^Chapter (\d+)$/, 'Chapitre $1'], [/^Page (\d+)$/, 'Page $1'], [/^Show (\d+) more$/, 'Voir $1 de plus'], [/^\+ Import EPUB$/, '+ Importer un EPUB'], [/^\+ Import$/, '+ Importer'], [/^(\d+) sections$/, '$1 sections']],
  it: [[/^(\d+) \/ (\d+) chapters$/, '$1 / $2 capitoli'], [/^All · (\d+)$/, 'Tutto · $1'], [/^Chapter (\d+)$/, 'Capitolo $1'], [/^Page (\d+)$/, 'Pagina $1'], [/^Show (\d+) more$/, 'Mostra altri $1'], [/^\+ Import EPUB$/, '+ Importa EPUB'], [/^\+ Import$/, '+ Importa'], [/^(\d+) sections$/, '$1 sezioni'], [/^(\d+) chapters$/, '$1 capitoli']],
};
// book text, examples, dictionary entries and anything typed stay as they are
const SKIP = '.flow,.rflow,.exbox,.exrow,.pvtext,.npage,.dictbox,.wikt,.defs,.phr,.chmgr input,textarea,input,select.refsel,[data-nt],.bt,.pt,.pbook h1,.bkhead h1,.word,.say,.sent';
let cur = 'en';
const ORIG = new WeakMap();
function tr(text) {
  const d = UI[cur]; if (!d) return null;
  const t = text.trim(); if (!t || t.length > 60) return null;
  if (d[t]) return text.replace(t, d[t]);
  for (const [re, to] of PATTERNS[cur]) if (re.test(t)) return text.replace(t, t.replace(re, to));
  if (t.includes(' · ')) { const parts = t.split(' · '); const out = parts.map((p) => d[p] || p); if (out.some((p, i) => p !== parts[i])) return text.replace(t, out.join(' · ')); }
  return null;
}
function doText(n) {
  const p = n.parentElement; if (!p || p.closest(SKIP)) return;
  const orig = ORIG.has(n) && ORIG.get(n).out === n.nodeValue ? ORIG.get(n).src : n.nodeValue;
  const out = cur === 'en' ? orig : tr(orig) ?? orig;
  if (out !== n.nodeValue) { n.nodeValue = out; }
  ORIG.set(n, { src: orig, out });
}
const ATTRS = ['aria-label', 'title', 'placeholder'];
function doEl(el) {
  if (el.closest?.('.flow,.rflow,.exbox,.npage,[data-nt]')) return;
  for (const a of ATTRS) {
    if (!el.hasAttribute(a)) continue;
    const key = 'data-i18n-' + a;
    const v = el.getAttribute(a), src = el.getAttribute(key) && el.getAttribute(key + '-o') === v ? el.getAttribute(key) : v;
    const out = cur === 'en' ? src : tr(src) ?? src;
    if (out !== v) el.setAttribute(a, out);
    el.setAttribute(key, src); el.setAttribute(key + '-o', out);
  }
  if (el.tagName === 'OPTION' && !el.closest('select.refsel,.pvsel')) { for (const n of el.childNodes) if (n.nodeType === 3) doText(n); }
}
function walk(root) {
  if (root.nodeType === 3) return doText(root);
  if (root.nodeType !== 1) return;
  if (root.closest(SKIP)) return;
  doEl(root);
  const it = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, { acceptNode: (n) => (n.nodeType === 1 && n.matches(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
  let n; while ((n = it.nextNode())) { if (n.nodeType === 3) doText(n); else doEl(n); }
}
let obs = null, busy = false;
export function setUiLang(l) {
  l = UI[l] ? l : 'en';
  document.documentElement.dataset.ui = l;
  if (l === cur && obs) return;
  cur = l;
  if (!obs) {
    obs = new MutationObserver((ms) => {
      if (busy) return; busy = true;
      try { for (const m of ms) { if (m.type === 'characterData') doText(m.target); else m.addedNodes.forEach(walk); } } finally { busy = false; }
    });
    obs.observe(document.body, { childList: true, subtree: true, characterData: true });
  }
  busy = true; try { walk(document.body); } finally { busy = false; }
}
export const uiLang = () => cur;
