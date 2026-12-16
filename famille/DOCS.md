# Appli Famille

L'appli familiale de Vincent et Laura, ouverte depuis le menu de Home Assistant.

## Utilisation

- Ouvrez **Famille** dans la barre latérale de l'appli Home Assistant.
- Chaque personne est reconnue par son compte Home Assistant : aucun compte en plus.
- Le bouton **Signaler**, en bas à droite, sert à noter un bug, une idée ou un changement.
- Dans **Retours**, le bouton **Copier pour Claude** copie tous les retours ouverts, prêts à coller dans la conversation.

## Données

- Les données sont dans `/data/famille.db`, à l'intérieur de l'add-on, sur le serveur de la maison.
- Elles font partie des sauvegardes Home Assistant (l'add-on s'arrête quelques secondes pendant la sauvegarde).
- **Réglages → Exporter mes données** télécharge une copie complète au format JSON.

## Raccourci sur l'écran d'accueil

- **Android** : appui long sur l'icône Home Assistant → raccourcis, ou dans l'appli HA, Paramètres → Compagnon → Raccourcis.
- **iPhone** : appli Raccourcis → nouveau raccourci « Ouvrir l'URL » `homeassistant://navigate/<adresse du panneau Famille>` → Ajouter à l'écran d'accueil.
