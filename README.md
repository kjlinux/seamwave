# Seamwave

Application Windows (10 et 11) pour assembler plusieurs fichiers audio en un seul.

Développé par **JUDE LABS**.

## Télécharger

Dernière version : [Releases](https://github.com/kjlinux/seamwave/releases/latest)

- `Seamwave Setup x.y.z.exe` : installeur, mises à jour automatiques
- `Seamwave x.y.z portable.exe` : sans installation

## Fonctions

- Import MP3, WAV, M4A, AAC, FLAC, OGG, OPUS, WMA, AIFF
- Ordre par glisser-déposer
- Éditeur à forme d'onde : couper, garder, plusieurs coupes par fichier
- Volume par fichier
- Jonction directe, silence ou fondu enchaîné
- Fondu au début et à la fin, normalisation
- Aperçu du collage complet avec lecture
- Export MP3, M4A, WAV, FLAC avec tags et pochette
- Projets `.seamwave`

## Développement

```bash
npm install
npm start          # lancer en développement
npm run dist       # construire l'installeur et le portable dans dist/
npm run release            # construire et envoyer en brouillon sur GitHub (GH_TOKEN requis)
npm run release:publish    # rendre la version publique (mises à jour envoyées)
```

Stack : Electron, JavaScript sans framework, ffmpeg (`ffmpeg-static`), `electron-builder`, `electron-updater`.

## Licence

Copyright © 2026 JUDE LABS. Tous droits réservés.

ffmpeg est distribué sous licence GPL ; voir `node_modules/ffmpeg-static/ffmpeg.exe.LICENSE`.
