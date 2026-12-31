# Classeur

API FastAPI qui extrait le texte des documents de cours et demande à Gemini de
les classer dans une liste fermée de matières.

## Configuration et lancement

La clé Gemini est requise dans `GEMINI_API_KEY`. Elle peut être définie comme
variable d'environnement ou dans un fichier `.env` chargé au démarrage.

```env
GEMINI_API_KEY=votre-cle-api
```

Lancer l'API depuis le dossier `classeur` avec :

```sh
uv run classeur
```

L'API écoute sur le port `8000`.

## Classification

Le bot envoie les documents au endpoint `POST /classify-course` sous forme
`multipart/form-data`, dans le champ `file`. L'API extrait jusqu'à 8 000
caractères de texte puis transmet le nom du fichier et le texte extrait à
Gemini. Les identifiants de modèles sont essayés dans l'ordre défini dans
`src/classeur/main.py`.

Le texte extrait est transmis à l'API Gemini pour classification. Ne pas traiter
de documents contenant des informations qui ne peuvent pas être envoyées à ce
service.

La réponse JSON contient :

```json
{
  "matieres": ["algorithmique"],
  "principale": "algorithmique",
  "confiance": 0.92,
  "ambigu": false,
  "raison": "Le document porte principalement sur les algorithmes."
}
```

Les matières connues sont `système d'information`, `algorithmique`,
`microprocesseur`, `mathématiques`, `réseaux` et `systèmes d'exploitation`.
`autre` est renvoyé lorsqu'aucune matière ne correspond clairement.

## Formats acceptés

- PDF, y compris les PDF scannés si Tesseract et les données de langue `fra` et
  `eng` sont installés.
- DOCX et PPTX.
- Anciens fichiers PPT, convertis avec LibreOffice (`libreoffice` ou `soffice`)
  installé et accessible dans le `PATH`.

Les fichiers dont le texte extrait contient moins de 20 caractères exploitables
sont refusés.

## Intégration au bot

Par défaut, le bot contacte `http://127.0.0.1:8000/classify-course`. Définir
`CLASSEUR_CLASSIFY_URL` dans l'environnement du bot pour utiliser une autre URL.
Le délai maximal d'attente est de 10 minutes; le modifier avec
`CLASSEUR_TIMEOUT_MS` (en millisecondes).

Les fichiers classifiés sont rangés dans le bucket R2 sous un préfixe correspondant
à la matière (par exemple `systeme-d-information/`). Les fichiers qui ne peuvent
pas être classifiés sont rangés sous `rangeLate/`.
