# Formats PowerPoint

Les fichiers `.pptx` sont lus directement. La lecture des anciens fichiers
`.ppt` nécessite LibreOffice (`libreoffice` ou `soffice`) installé et accessible
dans le `PATH` de l'application.

Les PDF scannés sont reconnus par OCR avec Tesseract. Installer Tesseract ainsi
que ses données de langue française et anglaise (`fra` et `eng`) pour activer
cette fonction; les PDF contenant déjà du texte continuent d'être lus sans OCR.

Le bot envoie chaque fichier au endpoint `/classify-course/` avant de le stocker.
Par défaut, il contacte `http://127.0.0.1:8000/classify-course/`; définir
`CLASSEUR_CLASSIFY_URL` dans l'environnement du bot pour utiliser une autre URL.
Le délai maximal d'attente est de 10 minutes par défaut; le modifier avec
`CLASSEUR_TIMEOUT_MS` (en millisecondes) si nécessaire.
Dans le bucket R2 configuré, les fichiers sont rangés sous un préfixe par matière
(par exemple `systeme-d-information/`). Les fichiers refusés comme non
classifiables par le classeur sont rangés sous `rangeLate/`.