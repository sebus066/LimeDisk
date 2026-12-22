<p align="center">
  <img src="docs/banniere.png" alt="LimeDisk : trouve les doublons, nettoie et transfère d'un disque à l'autre">
</p>

<p align="center">
  <a href="https://github.com/sebus066/logiciel-mac-nettoyage-disque-et-doublons/releases/latest"><b>Télécharger</b></a>
  &nbsp;·&nbsp; <a href="docs/Notice-LimeDisk.pdf"><b>Notice PDF</b></a>
  &nbsp;·&nbsp; <a href="#protections">Protections</a>
  &nbsp;·&nbsp; <a href="#développement">Développement</a>
</p>

LimeDisk libère de la place et déplace des fichiers d'un disque à l'autre, sur Mac et Windows. C'est le compagnon de
[ForgeDisk](https://github.com/sebus066/ForgeDisk) : la forge façonne, la lime enlève ce qui dépasse. Tout se passe sur l'ordinateur, sans connexion ni compte.

<table>
  <tr>
    <td width="33%"><img src="docs/captures/nettoyage.png" alt="Le nettoyage"></td>
    <td width="33%"><img src="docs/captures/espace.png" alt="La carte de l'espace disque"></td>
    <td width="33%"><img src="docs/captures/avancement.png" alt="Un transfert en cours"></td>
  </tr>
  <tr>
    <td><b>Nettoyer</b><br>Caches, fichiers temporaires, installeurs, vieux téléchargements</td>
    <td><b>Voir</b><br>Ce qui prend de la place, dossier par dossier</td>
    <td><b>Transférer</b><br>Copie ou déplacement, relu et comparé</td>
  </tr>
</table>

*Captures faites avec des données de démonstration.*

## Télécharger

Tous les fichiers sont sur la page [Releases](https://github.com/sebus066/logiciel-mac-nettoyage-disque-et-doublons/releases/latest).

| Système | Fichier |
|---|---|
| **Mac à puce Apple**, macOS 13 ou plus | `LimeDisk_1.2.0_mac_arm64.dmg` |
| **Mac Intel**, macOS 13 ou plus | `LimeDisk_1.2.0_mac_x64.dmg` |
| **Windows** 10 et 11 | `LimeDisk_1.2.0_x64-setup.exe` |
| **Windows**, sans installation | `LimeDisk_1.2.0_windows_x64.zip` |

L'app n'est signée ni par Apple ni par Microsoft : un avertissement s'affiche à la première ouverture.
La [notice](docs/Notice-LimeDisk.pdf) explique quoi faire, pas à pas.

## Protections

- Les fichiers vont à la corbeille. Seule l'action « Vider la corbeille » est définitive, et elle demande confirmation.
- Les doublons sont comparés sur leur contenu entier (SHA-256), jamais sur leur nom. Un groupe garde toujours un exemplaire, contrôlé de nouveau juste avant chaque suppression.
- En déplacement, l'original ne part à la corbeille que si tout l'élément a été copié et vérifié, et si le disque a confirmé l'écriture.
- Une photothèque, une app ou un projet est transféré comme un tout, jamais mélangé à un autre du même nom.
- La recherche de doublons laisse de côté les dossiers du système, les applications, les photothèques, les jeux installés et les fichiers iCloud ou OneDrive non téléchargés.
- L'app bloque ses propres connexions réseau.

## Limites connues

- Sur un disque APFS, deux doublons peuvent déjà partager la même place : le gain réel est alors inférieur au gain affiché.
- Les tags et attributs du Finder sont conservés sur les fichiers, pas sur les dossiers. Sous Windows, les droits d'accès particuliers ne sont pas copiés.
- La relecture d'une copie peut passer par la mémoire de l'ordinateur plutôt que par le disque. Éjecte toujours un disque externe avant de le débrancher.
- Le verrou du Finder n'est pas conservé sur les copies.
- Un transfert télécharge les fichiers iCloud ou OneDrive qu'il rencontre.

## Développement

```sh
npm install && npm start
npm test                      # LIMEDISK_TEST_VOLUME=<dossier d'un autre disque> pour tester entre volumes
npm run package -- mac        # .zip, et .dmg depuis un Mac
npm run package -- windows    # installeur et .zip ; demande makensis et zip
node docs/source/notice.js    # bannière et notice PDF
```

`src/lib` contient les moteurs, `src/ui` l'interface. À chaque envoi, GitHub teste l'app installée sur un vrai Mac et un vrai Windows.
Un tag `v1.2.0` publie la version, avec le texte de `docs/source/version.md`.
