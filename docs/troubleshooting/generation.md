# Dépannage — Moteur de génération et paramètres

Fait partie du dépannage d'ACE-Step Studio : l'index de toutes les sections est
dans [`TROUBLESHOOTING.md`](../../TROUBLESHOOTING.md). Les numéros (§N) restent ceux
de l'ancien fichier unique, cités tels quels dans le code et le CHANGELOG.

---

<a id="s11"></a>

## 11. Son dégradé après changement de modèle — DCW

**Symptôme.** Audio saturé, écrêté, sans dynamique. Dans les logs, `Peak=1.0000`
systématiquement avant normalisation.

**Cause.** La correction DCW s'applique à *chaque* pas de diffusion. Le réglage
par défaut (`mode=double`, `scaler=0.05`, `high_scaler=0.02`, `wavelet=haar`)
est calibré pour `acestep-v15-xl-turbo-bf16`, qui tourne en 8 steps. Avec
`acestep-v15-base` et ses 50 steps, la correction s'applique six fois plus
souvent et la dérive devient audible.

**Solution.** Désactiver DCW dès que le nombre de steps dépasse ~20, ou réduire
fortement le scaler (0,01 au lieu de 0,05) et repasser en mode `single`.
`Peak` doit alors retomber autour de 0,87.

**Constat général.** L'auto-ajustement des paramètres au changement de modèle
(`app/components/CreatePanel.tsx`, ~l. 684-711) ne couvre pas DCW. Un réglage
calibré pour turbo reste en place après une bascule vers `base` et dégrade la
sortie sans avertissement.

---

<a id="s12"></a>

## 12. Mode Simple — charge utile parallèle et divergente

**Symptôme.** DCW reste actif en mode Simple alors que l'interrupteur est
visuellement désactivé.

**Cause.** `CreatePanel.tsx` construit **deux charges utiles distinctes**
(`onGenerate(effectiveCustomMode ? {...} : {...})`, ~l. 1620 et 1753). Le bloc
Simple omet entièrement les cinq champs DCW. Côté serveur,
`app/server/src/services/acestep.ts` applique alors sa valeur par défaut :

```ts
dcw_enabled: params.dcwEnabled ?? true,
```

Champ absent → DCW actif, quel que soit l'état de l'interrupteur, qui n'existe
que dans les réglages avancés du mode Personnalisé.

**Règle.** Tout champ ajouté à la charge utile du mode Personnalisé doit être
examiné pour le mode Simple. Le bloc Simple fixe aussi `inferenceSteps: 12` et
`guidanceScale: 9.0` en dur — valeurs calibrées pour le modèle turbo, mal
adaptées à `acestep-v15-base`.

---

<a id="s13"></a>

## 13. Instrumental — le drapeau est ignoré par le moteur

**Symptôme.** Le morceau contient du chant malgré l'interrupteur « Instrumental »
activé, et malgré « Langue du chant : Auto / Instrumental » et « Genre de la
voix : Auto ».

**Cause.** Le drapeau `instrumental` est bien transmis dans la charge utile,
mais le moteur ne l'interprète pas : **seul le contenu du champ paroles compte**.
En mode Simple, `lyrics: ''` partait avec `instrumental: true` — le moteur
générait donc des paroles librement.

**Solution.** Forcer le marqueur que le moteur reconnaît, dans les deux charges
utiles :

```tsx
const finalLyrics = instrumental ? '[Instrumental]' : effLyrics;
const finalStyle  = instrumental ? effStyle : styleWithGender;
```

Neutraliser aussi `styleWithGender` : l'indice `Male vocals` / `Female vocals`
injecté dans le style pousse le modèle vers du chant même en instrumental.

---

<a id="s15"></a>

## 15. Cover — l'instruction du DiT n'était jamais celle prévue

**Symptôme.** Les générations Cover produisent des artefacts massifs. Il faut
descendre la Force de reprise à 0 pour obtenir de la musique — c'est-à-dire
neutraliser le cover lui-même.

**Cause.** `app/server/src/services/acestep.ts` (~l. 186) prévoit une instruction
différente selon la tâche :

```ts
instruction_display_gen: params.instruction || (
  taskType === 'cover'   ? 'Generate audio semantic tokens based on the given conditions:' :
  taskType === 'repaint' ? 'Repaint the mask area based on the given conditions:' :
                           'Fill the audio semantic mask based on the given conditions:'
),
```

Mais `CreatePanel.tsx` initialisait l'état avec la valeur du text2music codée en
dur :

```ts
const [instruction, setInstruction] = useState('Fill the audio semantic mask based on the given conditions:');
```

Jamais vide, donc `params.instruction ||` court-circuitait systématiquement. Les
branches cover et repaint étaient du **code mort**. Le DiT recevait des latents
source *plus* l'instruction du text2music — deux conditionnements contradictoires.

**Solution.** Défaut à `''`, instruction effective affichée en `placeholder` via
`defaultInstructionFor(taskType)`. Une valeur persistée égale à l'ancien défaut
(`LEGACY_INSTRUCTION_DEFAULT`) est traitée comme vide, sinon chaque « réutiliser
les paramètres » réintroduit le bug.

**Diagnostic.** Dans les logs du moteur, la ligne `# Instruction` doit afficher
`Generate audio semantic tokens...` pour un cover :

```
# Instruction
Generate audio semantic tokens based on the given conditions:
```

Si elle affiche encore `Fill the audio semantic mask...`, une valeur persiste dans
les réglages sauvegardés — vider le champ à la main dans les avancés.

---

<a id="s16"></a>

## 16. Artefacts résiduels en cover — « Nouvelle prise » à variance maximale

**Symptôme.** Après le correctif [§15](#s15), il reste environ la moitié des artefacts, et
aucun réglage de cover ne les fait disparaître.

**Cause.** Le retake (`retakeVariance` / `retakeSeed`) était actif à variance 1,00
avec une graine à `-1` : un tirage de bruit indépendant, à intensité maximale,
mélangé à chaque génération. Le réglage traînait activé depuis des essais
antérieurs, restauré par les réglages sauvegardés.

Mesures à graine de génération fixe, même source, même caption :

| Force de reprise | Platitude spectrale (prise ON) | (prise OFF) | Énergie > 5 kHz vs source |
|---|---|---|---|
| 25 % | 0,1684 | **0,1550** | +0,0 % → −6,5 % |
| 50 % | 0,1840 | **0,1626** | +22,8 % → −0,7 % |
| 75 % | 0,1697 | **0,1633** | +3,6 % → +1,0 % |

Éteindre la prise ramène les trois rendus au niveau spectral de la source.

**Solution.** Interrupteur d'activation explicite (`retakeEnabled`), panneau replié
quand il est éteint, variance initialisée à 0,50 à l'activation, avertissement
au-delà de 0,70.

**Constat annexe.** La Force de reprise (`audioCoverStrength`) est quasi inerte
entre 0 et 75 % : enveloppe 0,903 / 0,897 / 0,897, chroma 0,933 / 0,943 / 0,946.
Elle ne contrôle **pas** la ressemblance à la source, contrairement à ce
qu'annonçait son libellé d'origine.

---

<a id="s17"></a>

## 17. La graine de génération — quatre pièges

**Symptôme.** Deux générations aux réglages identiques donnent des résultats
radicalement différents, alors que la graine semble fixée.

**Piège 1 — deux panneaux nommés « graine ».** `retakeSeed` (variation sur une
prise) et `seed` (génération) se ressemblent et se suivent dans les avancés.
Renommés « Graine de la variation » et « Graine de génération », et réordonnés
pour que la seconde précède la première.

**Piège 2 — `-1` vaut « aléatoire ».** Éteindre l'interrupteur sans saisir de
nombre ne fixe rien : le moteur interprète `-1` comme un tirage. La bascule tire
désormais une graine réelle, un bouton permet d'en repiocher une, et un
avertissement s'affiche si la valeur retombe à `-1` ou `0`.

**Piège 3 — génération multiple.** `CreatePanel.tsx` (~l. 1759) :

```ts
randomSeed: randomSeed || i > 0,
```

Seule la première variante suit la graine ; les suivantes repassent en aléatoire.
Comportement inchangé, mais signalé quand `bulkCount > 1`.

**Piège 4 — graine de variation à `-1`.** Même avec la graine de génération fixée,
une prise active à `-1` réintroduit de l'aléatoire. Avertissement ajouté.

---

<a id="s19"></a>

## 19. Quel moteur tourne réellement

**Piège de lecture de code.**
`.venv/lib/python3.12/site-packages/diffusers/pipelines/ace_step/pipeline_ace_step.py`
existe, se laisse lire, et contient bien un pipeline ACE-Step — **mais ce n'est pas
lui qui s'exécute**. Les logs viennent de `acestep.core.generation.handler.*` et
`acestep.inference`, c'est-à-dire du paquet `acestep` de `ACE-Step-1.5/`.

Une analyse entière du chemin de conditionnement a été menée sur le mauvais fichier
avant que les noms de modules du log ne le révèlent.

**Réflexe.** Avant toute analyse de pipeline, lire les noms de modules dans le log
pour identifier le code réellement chargé. Le point d'entrée utile est
`ACE-Step-1.5/acestep/core/generation/handler/generate_music_request.py`,
fonction `_prepare_reference_and_source_audio`.

---

<a id="s20"></a>

## 20. `reference_audio` et `src_audio` sont indépendants — `audio2audio` n'existe pas

**Constat.** `acestep.ts` (~l. 159-160) prépare les deux audios et les transmet
tous deux dans le même payload, sans exclusion mutuelle. Côté pipeline,
`refer_audio_acoustic` et `src_latents` sont deux canaux de conditionnement
distincts. Un mode combinant les deux est donc réalisable sans toucher au backend.

**Mais** `audio2audio` n'existe pas côté moteur :

```ts
// acestep.ts ~l. 170
const taskType = (params.taskType === 'audio2audio' ? 'cover' : params.taskType) || 'text2music';
// acestep.ts ~l. 625
if ((params.taskType === 'cover' || params.taskType === 'audio2audio') && !params.sourceAudioUrl && !params.audioCodes) { ... }
```

Réécrit en `cover`, puis rejeté faute de source. Un mode « référence seule » doit
donc envoyer `taskType: 'text2music'` avec l'URL dans `referenceAudioUrl` — accepté
tel quel par `generate.ts` (~l. 423). Validé à l'écoute : le morceau est bien
coloré par la référence.

**Note.** Une référence instrumentale ne force pas une sortie instrumentale : ce
sont le champ paroles et le drapeau `instrumental` qui décident (voir [§13](#s13)).

---

<a id="s21"></a>

## 21. Paramètres morts — motif récurrent

Un champ accepté et défaulté par le serveur, qu'aucun état du frontend n'alimente.
Il passe inaperçu parce que le défaut est silencieux.

- `coverNoiseStrength` — `params.coverNoiseStrength ?? 0.0` côté serveur, aucun
  état côté UI, donc toujours 0. Câblé depuis.
- `no_fsq` — codé en dur à `false` dans `acestep.ts`, alors que le moteur connaît
  `cover-nofsq`. Toujours inatteignable depuis l'interface.
- `isUploadingSource` — état jamais positionné, corrigé antérieurement.
- `instruction` — cas inverse : un état *toujours* rempli qui neutralisait la
  logique serveur ([§15](#s15)).

**Réflexe.** Avant d'ajouter un curseur, vérifier dans `acestep.ts` que le
paramètre n'existe pas déjà, orphelin. Et symétriquement (voir [§12](#s12)), tout champ
ajouté à une charge utile doit être examiné pour l'autre.

---

<a id="s22"></a>

## 22. Méthode — tester un paramètre de génération

**Sans graine fixe, on mesure le hasard.** Deux générations aux réglages identiques
se sont écartées davantage l'une de l'autre (corrélation d'enveloppe 0,86) que
25 % et 75 % de Force de reprise ne s'écartaient entre elles. Plusieurs conclusions
intermédiaires ont été invalidées pour cette seule raison.

**Conditions d'un test contrôlé.**

1. Graine de génération fixée sur un **nombre réel**, pas `-1`.
2. Nombre de variantes à **1**.
3. « Nouvelle prise » **éteinte**.
4. Un seul paramètre modifié entre les rendus.

Ces conditions réunies, les rendus corrèlent entre eux à 0,977–0,996 : la graine
gouverne tout, et l'effet du paramètre devient lisible.

**Métriques utiles**, calculées par FFT sur un mono 16 kHz (fenêtre 2048, saut
512) :

- *Corrélation d'enveloppe* — log de l'énergie par trame. Suit la structure :
  montées, creux, arrangement. Survit à un changement d'orchestration.
- *Chroma image par image* — similarité cosinus sur 12 classes de hauteur, bande
  80–4000 Hz. Suit l'harmonie. C'est la bonne mesure de « même morceau ».
- *Énergie au-dessus de 5 kHz* et *platitude spectrale* — détectent les artefacts.
  À comparer **à la source**, pas dans l'absolu.

**À éviter.** La corrélation de forme d'onde brute. Deux rendus du même morceau
décalés de quelques millisecondes tombent à 0,10 et donnent l'illusion qu'ils
n'ont rien en commun — erreur commise et corrigée pendant cette session.

**Limite.** Les métriques spectrales et l'oreille divergent parfois : sur une série,
le rendu jugé le meilleur à l'écoute était celui qui mesurait le plus d'excès de
haute fréquence. L'oreille reste l'arbitre.

---

<a id="s23"></a>

## 23. `cover_noise_strength` — un paramètre masqué mais toujours envoyé

**Symptôme.** En mode Inspiration, le rendu n'est plus de la musique mais du
bruit. Aucun réglage visible du panneau AUDIO ne permet de le corriger : il faut
basculer en mode Cover pour atteindre un curseur qui, lui, agit bien sur
l'Inspiration.

**Mesures** (référence de 120 s, comparée à la source) :

| | Platitude spectrale | Énergie > 5 kHz | Enveloppe vs source |
|---|---|---|---|
| source | 0,166 | 0,032 | — |
| Inspiration, bruit à 0,20 | **0,454** | **0,116** | **−0,067** |
| Cover propre, bruit à 0,20 | 0,175 | 0,031 | 0,900 |

Une platitude de 0,45 est proche du bruit blanc ; une corrélation d'enveloppe de
−0,07 signifie qu'il ne reste aucun lien avec l'audio de référence.

**Cause.** Deux erreurs combinées, introduites en exposant le paramètre mort
`coverNoiseStrength` (voir [§21](#s21)) :

1. Son défaut est passé de 0 à 0,20 — alors qu'il valait 0 depuis toujours,
   faute d'état côté frontend.
2. Le curseur a été masqué hors du mode source, sur l'hypothèse **non vérifiée**
   que `cover_noise_strength` ne s'appliquait qu'à la branche `src_audio`.

Or `acestep.ts` transmet le champ **quel que soit le mode** :

```ts
cover_noise_strength: params.coverNoiseStrength ?? 0.0,
```

Masquer le curseur cachait donc la valeur sans la neutraliser. Le paramètre agit
en réalité sur les deux branches, mais avec des effets opposés : progressif et
utile côté `src_audio`, destructeur côté `reference_audio`. Le libellé
« Fidélité » ne vaut que pour le Cover.

**Solution.** Défaut ramené à 0, seule valeur sûre dans tous les modes. Les deux
curseurs (Reprise et Fidélité) affichés en permanence. En mode Inspiration, le
pourcentage passe en rouge dès qu'il dépasse 0, avec une aide dédiée.

**Règle générale.** *Ne jamais masquer un contrôle dont la valeur continue d'être
envoyée.* Soit le champ est neutralisé dans la charge utile en même temps qu'il
est masqué, soit le contrôle reste visible. Un curseur invisible dont la valeur
part quand même est pire qu'un curseur inutile : il rend le réglage
inatteignable sans le rendre inoffensif.

**Corollaire méthodologique.** Le commentaire justifiant le masquage était une
déduction de lecture de code, pas une mesure — et il a été traité comme acquis.
Voir [§22](#s22) : un test contrôlé aurait coûté trois générations.

---

<a id="s24"></a>

## 24. Suppression du mode Simple — trois pièges au passage

**Contexte.** Les modes Simple et Personnalisé construisaient des charges utiles
divergentes ([§12](#s12)), source de plusieurs bugs. Le mode Simple a été supprimé, la
description « Décrivez votre chanson » remontée dans le panneau unifié.

**Piège 1 — la requête part en 400 sans que rien ne le dise.**
`generate.ts` (~l. 423) exige `style` OU `lyrics` OU un audio de référence. La
description n'entre pas dans cette validation : elle doit d'abord être
développée par le pré-vol OpenRouter. Une description seule produisait
`400: Style, lyrics, or reference audio required for custom mode`, visible
uniquement dans la console du navigateur.

**Piège 2 — le déclenchement du pré-vol.** Le garde d'origine était
`!customMode && useOpenRouter && !activeLmModel`. Deux erreurs :

- `!activeLmModel` supposait qu'un LM local pouvait prendre le relais. Il sait
  écrire des paroles mais **pas de style**, donc il ne satisfait jamais la
  validation à lui seul.
- Une première correction exigeait style ET paroles vides, ce qui laissait le
  cas « style écrit + paroles vides » sans aucun rédacteur.

Règle retenue : le pré-vol se déclenche dès que **les paroles** sont vides et
qu'une description existe.

```ts
const preflightWillRun =
  useOpenRouter && Boolean(songDescription.trim()) && !lyrics.trim();
```

**Piège 3 — l'échec du pré-vol était fatal.** Une clé OpenRouter refusée
(`401 User not found`) faisait tomber toute la génération, alors qu'un style
saisi suffisait à produire un morceau. Le pré-vol est désormais facultatif quand
la charge utile tient debout sans lui :

```ts
const payloadValidWithoutDraft =
  Boolean(style.trim() || lyrics.trim() || referenceAudioUrl.trim() || sourceAudioUrl.trim());
```

**Défaut connexe corrigé.** `effStyle` et `effLyrics` plaçaient le brouillon du
LLM **avant** le champ saisi par l'utilisateur : un style écrit à la main était
écrasé. L'ordre est désormais champ → brouillon → ref.

**Règle générale.** Un `return` muet dans un gestionnaire de clic donne un
bouton mort. Soit le bouton est désactivé avec la raison affichée, soit l'action
part. Jamais un clic sans effet ni explication.

---

<a id="s31"></a>

## 31. « Failed to … » — le vrai message d'erreur de Gradio était masqué

**Symptôme.** L'interface n'affiche qu'un texte générique (« Failed to load dataset »)
alors que le log serveur contient la cause exacte.

**Cause.** Le client Gradio lève un objet simple `{ type: 'status', message, … }`, pas
une `Error`. Dix-neuf blocs `catch` de `training.ts` faisaient
`error instanceof Error ? error.message : '<texte>'` : le test était faux, et le texte
générique masquait la cause.

**Correctif.** `gradioErrorMessage(error, fallback)` (`gradio-value.ts`) renvoie le
vrai message, tronqué à 600 caractères. À utiliser dans toute nouvelle route qui
appelle Gradio.

---

<a id="s54"></a>

## 54. Contrôle de santé : le moteur occupé était pris pour un « zombie »

**Symptôme (2026-10-14, Linux, RTX 5060).** Pendant le premier appel du modèle de langage (« Créer un échantillon »), la console affiche `[Pipeline] Health check failed: no response (1/3)` puis `(2/3)`. Au troisième échec, le serveur tue le moteur (`Zombie detected, killing process...`) et le relance.

**Cause.** Le décodage contraint du modèle de langage s'exécute dans la boucle d'événements du moteur : tant qu'il dure, le moteur ne répond à aucune sonde. Ça prend ~25 s sur GPU à froid (10 tokens/s, 235 tokens), bien davantage sur CPU. Le serveur sonde toutes les 10 s (délai 5 s) et tuait le moteur après 3 échecs, soit 30 s de silence.

**Correctif.** Le silence toléré est `PIPELINE_HEALTH_TOLERANCE_SEC` s'il est défini, sinon `ACESTEP_GENERATION_TIMEOUT` (3600 s en mode CPU, posé par le profil matériel), et jamais moins de 120 s. Les échecs sont journalisés au premier puis toutes les minutes, avec « Health check recovered » au retour. Un vrai moteur planté est détecté plus tard (2 min sur GPU), mais s'il meurt, sa sortie est détectée tout de suite par le gestionnaire du processus.

**Non vérifié.** Le correctif n'a pas été exercé sur le Ryzen (CPU) ; les tests simulent la sonde avec des horloges factices.
