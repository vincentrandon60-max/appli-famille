# Appli Famille

Add-on Home Assistant : l'appli familiale de Vincent et Laura (calendrier, courses, tâches, congés, jardin, bricolage).
Les données restent sur le serveur de la maison ; ce dépôt ne contient que le code.

## Installation dans Home Assistant

1. **Paramètres → Modules complémentaires → Boutique des modules complémentaires**.
2. Menu **⋮** en haut à droite → **Dépôts** → coller `https://github.com/vincentrandon60-max/appli-famille` → **Ajouter** → **Fermer**.
3. Recharger la page : la section **Appli Famille** apparaît en bas de la boutique → **Famille** → **Installer**.
4. Une fois installé : **Démarrer**, puis activer **Afficher dans la barre latérale**.
5. Ouvrir **Famille** dans le menu de gauche.

## Mises à jour

À chaque nouvelle version, Home Assistant affiche **Mise à jour disponible** sur l'add-on.
Avant de mettre à jour, laisser cochée l'option **Sauvegarder avant la mise à jour** : c'est le point de retour.

## Retour en arrière

### Si l'appli ne plaît pas du tout (tout enlever)

1. **Paramètres → Modules complémentaires → Famille → Désinstaller**. L'add-on et ses données sont supprimés.
2. Boutique → **⋮ → Dépôts** → supprimer l'adresse du dépôt.

Rien d'autre n'est modifié dans Home Assistant : pas d'automatisation, pas d'appareil, pas de fichier de configuration.
Home Assistant redevient exactement comme avant.

### Si une nouvelle version pose problème (revenir à la version d'avant)

1. **Paramètres → Système → Sauvegardes** → ouvrir la sauvegarde créée automatiquement juste avant la mise à jour (son nom contient « famille »).
2. Cocher uniquement l'add-on **Famille** → **Restaurer**. L'ancienne version revient avec ses données.
3. Prévenir Claude : il republie l'ancienne version sous un nouveau numéro, pour que Home Assistant ne repropose pas la version fautive.

### Côté code

Chaque version publiée est aussi conservée dans une branche `version/x.y.z` de ce dépôt,
et la branche `avant-appli` garde l'état du dépôt avant la première version.

## Structure

```
repository.yaml        description du dépôt pour Home Assistant
famille/config.yaml    réglages de l'add-on (version, ingress, icône)
famille/Dockerfile     image Node 24 (aucune dépendance externe)
famille/CHANGELOG.md   historique, affiché dans HA et dans l'appli
famille/app/server.js  serveur HTTP + API
famille/app/db.js      base SQLite et migrations
famille/app/public/    interface (HTML, CSS, JS)
```

Développement local : `cd famille/app && DEV=1 node server.js` puis ouvrir http://localhost:8099.
