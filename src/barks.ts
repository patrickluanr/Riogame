// Pedestrian barks (PT-BR default, EN pool available): canned text lines
// by archetype x context, picked
// deterministically from a seed. No voice assets, no unseeded randomness: the same
// (archetype, context, seed, count) always yields the same line, so a walker
// greeted twice in a replay says the same things. Lines stay warm and funny;
// context (beach, shops, commute) varies, never district or income.

export type BarkArchetype =
  'generic' | 'promenade' | 'shopper' | 'commuter' | 'vendor' | 'jogger' | 'beach' | 'elderly'

export type BarkContext =
  'ambient' | 'annoyed' | 'greeted' | 'insulted' | 'startled' | 'crossing' | 'rain' | 'thanks'

/** Bark text language; mirrors Settings.language in settings.ts. */
export type BarkLanguage = 'pt' | 'en'

/** Minimum spacing between player-triggered barks (ui.ts gate). */
export const BARK_COOLDOWN_MS = 1200

/** Reputation is a small bounded score, never farmable without limit. */
export const REPUTATION_LIMIT = 50
export const clampReputation = (value: number) =>
  Math.max(-REPUTATION_LIMIT, Math.min(REPUTATION_LIMIT, Number.isFinite(value) ? value : 0))

// Every context has a generic pool; archetypes override the contexts where
// they have something specific to say and fall back to generic elsewhere.
const GENERIC: Record<BarkContext, readonly string[]> = {
  ambient: [
    'Que calor hoje, hein?',
    'O Rio tá bonito demais hoje.',
    'Vou só ali e já volto.',
    'Alguém viu meu ônibus?',
    'Esse trânsito não anda.',
    'Depois eu passo no mercado.',
    'Olha essa vista, gente.',
    'Tô atrasado, tô atrasado…',
  ],
  annoyed: [
    'Ei! Olha por onde anda!',
    'Calma aí, meu amigo!',
    'Quase me derrubou!',
    'A calçada é de todo mundo!',
    'Ôpa! Cuidado!',
    'Assim não dá, né?',
  ],
  greeted: [
    'Opa, tudo bem?',
    'E aí! Beleza?',
    'Oi! Bom dia!',
    'Fala aí!',
    'Tudo tranquilo?',
    'Opa! Como vai?',
  ],
  insulted: [
    'Que isso, cara?',
    'Sem necessidade disso.',
    'Vai procurar o que fazer.',
    'Educação passou longe, hein?',
    'Ignora, ignora…',
    'Que feio isso.',
  ],
  startled: [
    'Ai! Que susto!',
    'Meu Deus do céu!',
    'Quase morri agora!',
    'Você quer me matar?!',
    'Coração disparou aqui!',
  ],
  crossing: [
    'Espera o sinal fechar…',
    'Agora vai, agora vai!',
    'Olha pros dois lados!',
    'Esse sinal demora demais.',
    'Corre que tá fechando!',
  ],
  rain: [
    'Eita, choveu de repente!',
    'Cadê meu guarda-chuva?',
    'Vou esperar embaixo da marquise.',
    'Essa chuva não tava no plano.',
    'Molhou tudo!',
  ],
  thanks: ['Valeu, obrigado!', 'Muito obrigado, viu?', 'Agradeço demais!', 'Você salvou meu dia!'],
}

const POOLS: Record<BarkArchetype, Partial<Record<BarkContext, readonly string[]>>> = {
  generic: {},
  promenade: {
    ambient: [
      'Calçadão cheio hoje!',
      'Vou até o posto seis e volto.',
      'Que brisa boa essa.',
      'Água de coco depois da caminhada.',
      'Olha o mar hoje, que cor!',
      'Todo dia esse mesmo caminho.',
    ],
    greeted: ['Opa! Bom passeio!', 'E aí! Aproveitando o calçadão?', 'Oi! Dia lindo, né?'],
  },
  shopper: {
    ambient: [
      'Será que tem meu número?',
      'Só vou olhar, não vou comprar.',
      'Essa sacola tá pesando…',
      'Preciso passar na farmácia.',
      'A promoção é só hoje!',
      'Esqueci a lista de novo.',
    ],
    annoyed: [
      'Cuidado com minhas sacolas!',
      'Ei, quase derrubou minhas compras!',
      'Olha as sacolas, gente!',
    ],
  },
  commuter: {
    ambient: [
      'O metrô tá lotado essa hora.',
      'Se eu perder esse ônibus, já era.',
      'Reunião em dez minutos…',
      'Café primeiro, depois o resto.',
      'Sexta-feira chega logo, por favor.',
      'Meu chefe já mandou três mensagens.',
    ],
    crossing: [
      'Abre logo esse sinal!',
      'Vou perder o ônibus por sua causa, sinal!',
      'Vai, vai, vai!',
    ],
  },
  vendor: {
    ambient: [
      'Olha a água gelada, olha o mate!',
      'Biscoito Globo, quem quer?',
      'Queijo coalho na brasa, freguesia!',
      'Chega mais, tem pra todo mundo!',
      'Mate com limão, geladinho!',
      'Olha o milho cozido!',
    ],
    greeted: ['Fala, freguesia! Vai querer o quê?', 'Opa! Chega mais!', 'E aí! Um mate gelado?'],
    thanks: [
      'Valeu, freguesia! Volta sempre!',
      'Obrigado! Bom passeio!',
      'Agradeço, viu? Até logo!',
    ],
  },
  jogger: {
    ambient: [
      'Só mais dois quilômetros.',
      'Mantém o ritmo, mantém o ritmo.',
      'Hoje eu bato meu recorde.',
      'Hidrata, respira, continua.',
      'Esse sol tá de matar.',
    ],
    annoyed: ['Sai da frente, por favor!', 'Passando! Licença!', 'Cuidado, tô no ritmo!'],
  },
  beach: {
    ambient: [
      'A água tá uma delícia hoje!',
      'Passa o protetor de novo.',
      'Quem topa um futevôlei?',
      'Vou dar um mergulho rapidinho.',
      'Guarda meu lugar na areia, tá?',
      'Esse sol de meio-dia é brabo.',
    ],
    greeted: ['E aí! Bora pra água?', 'Opa! Dia perfeito de praia, né?', 'Fala aí! Já mergulhou?'],
  },
  elderly: {
    ambient: [
      'No meu tempo isso aqui era bem diferente.',
      'Vou sentar um pouquinho naquele banco.',
      'Caminhada de manhã faz bem pra saúde.',
      'Meu neto vem me visitar domingo.',
      'Devagar e sempre, né?',
      'Que saudade de quando eu dançava.',
    ],
    greeted: [
      'Bom dia, meu filho!',
      'Olá! Que gentileza a sua.',
      'Oi, querido. Tudo bem com você?',
    ],
    annoyed: ['Cuidado comigo, jovem!', 'Quase derrubou a vovó aqui!', 'Respeita os mais velhos!'],
  },
}


// English pool: generic for every context plus overrides where flavour
// matters. Selected via the lang parameter; PT remains the default so
// existing callers (world.bark) keep Rio voices until the integrator
// passes settings.language through.
const GENERIC_EN: Record<BarkContext, readonly string[]> = {
  ambient: [
    'Hot one today, huh?',
    'Rio is looking beautiful today.',
    'Just popping over there, back in a sec.',
    'Has anyone seen my bus?',
    'This traffic is not moving.',
    'I will stop by the market later.',
    'Look at that view, everyone.',
    'I am late, I am late…',
  ],
  annoyed: [
    'Hey! Watch where you are going!',
    'Easy there, friend!',
    'You nearly knocked me over!',
    'The sidewalk is for everyone!',
    'Whoa! Careful!',
    'Come on, really?',
  ],
  greeted: ['Hey, how is it going?', 'Hi there!', 'Morning!', 'Hey!', 'All good?', 'How are you?'],
  insulted: [
    'What was that for?',
    'That was uncalled for.',
    'Go find something better to do.',
    'Manners are free, you know?',
    'Ignore it, ignore it…',
    'That is just rude.',
  ],
  startled: [
    'Ah! You scared me!',
    'Good grief!',
    'I nearly died just now!',
    'Are you trying to kill me?!',
    'My heart is pounding!',
  ],
  crossing: [
    'Wait for the light…',
    'Now, now, go!',
    'Look both ways!',
    'This light takes forever.',
    'Hurry, it is changing!',
  ],
  rain: [
    'Whoa, sudden rain!',
    'Where is my umbrella?',
    'I will wait under the awning.',
    'This rain was not in the plan.',
    'Everything got soaked!',
  ],
  thanks: ['Thanks a lot!', 'Thank you so much!', 'Really appreciate it!', 'You saved my day!'],
}

const POOLS_EN: Record<BarkArchetype, Partial<Record<BarkContext, readonly string[]>>> = {
  generic: {},
  promenade: {
    ambient: [
      'The boardwalk is packed today!',
      'Walking to Posto Seis and back.',
      'What a nice breeze.',
      'Coconut water after the walk.',
      'Look at the colour of the sea today!',
      'Same route every day.',
    ],
    greeted: ['Hey! Enjoying the boardwalk?', 'Hi! Beautiful day, right?', 'Hey there!'],
  },
  shopper: {
    ambient: [
      'I wonder if they have my size.',
      'Just looking, not buying.',
      'This bag is getting heavy…',
      'I need to stop by the pharmacy.',
      'The sale is today only!',
      'Forgot the list again.',
    ],
    annoyed: ['Careful with my bags!', 'Hey, nearly knocked my shopping over!', 'Watch the bags, please!'],
  },
  commuter: {
    ambient: [
      'The metro is packed at this hour.',
      'If I miss this bus, that is it.',
      'Meeting in ten minutes…',
      'Coffee first, then everything else.',
      'Friday cannot come soon enough.',
    ],
    crossing: ['Come on, light!', 'Go, go, go!', 'I will miss my bus because of this light!'],
  },
  vendor: {
    ambient: [
      'Cold water, iced mate!',
      'Globo biscuits, who wants some?',
      'Grilled coalho cheese, folks!',
      'Come closer, there is plenty for everyone!',
      'Mate with lemon, ice cold!',
    ],
    greeted: ['Hey there! What can I get you?', 'Come on over!', 'An iced mate?'],
    thanks: ['Thanks! Come back anytime!', 'Thank you! Enjoy your walk!', 'Appreciate it, see you soon!'],
  },
  jogger: {
    ambient: [
      'Just two more kilometres.',
      'Keep the pace, keep the pace.',
      'Today I beat my record.',
      'Hydrate, breathe, keep going.',
    ],
    annoyed: ['Coming through, please!', 'On your left!', 'Careful, I am in the zone!'],
  },
  beach: {
    ambient: [
      'The water is lovely today!',
      'Reapply the sunscreen.',
      'Who is up for footvolley?',
      'Quick dip, back in a minute.',
      'Save my spot on the sand, okay?',
    ],
    greeted: ['Hey! Heading into the water?', 'Perfect beach day, right?', 'Been in yet?'],
  },
  elderly: {
    ambient: [
      'Back in my day this place was very different.',
      'I will sit on that bench for a bit.',
      'A morning walk is good for the health.',
      'My grandson visits on Sunday.',
      'Slow and steady, right?',
    ],
    greeted: ['Good morning, dear!', 'Hello! How kind of you.', 'Hi, sweetheart. How are you?'],
    annoyed: ['Careful with me, youngster!', 'Nearly knocked grandma over!', 'Respect your elders!'],
  },
}

export const BARK_ARCHETYPES = Object.keys(POOLS) as BarkArchetype[]
export const BARK_CONTEXTS = Object.keys(GENERIC) as BarkContext[]

/** The pool a pick draws from: archetype override, else the generic pool. */
export function barkPool(
  archetype: BarkArchetype,
  context: BarkContext,
  lang: BarkLanguage = 'pt',
): readonly string[] {
  return lang === 'en'
    ? (POOLS_EN[archetype][context] ?? GENERIC_EN[context])
    : (POOLS[archetype][context] ?? GENERIC[context])
}

// Integer hash (FNV-1a style) over the pick coordinates. Pure and stable
// across runs/platforms: no unseeded randomness anywhere near world content.
function hashPick(archetype: string, context: string, seed: number, count: number): number {
  let h = 2166136261
  const mix = (n: number) => {
    h ^= n & 0xff
    h = Math.imul(h, 16777619)
    h ^= (n >> 8) & 0xff
    h = Math.imul(h, 16777619)
    h ^= (n >> 16) & 0xff
    h = Math.imul(h, 16777619)
    h ^= (n >> 24) & 0xff
    h = Math.imul(h, 16777619)
  }
  for (let i = 0; i < archetype.length; i++) mix(archetype.charCodeAt(i))
  for (let i = 0; i < context.length; i++) mix(context.charCodeAt(i))
  mix(seed | 0)
  mix(count | 0)
  return h >>> 0
}

/**
 * Deterministic bark selection. `seed` identifies the walker (slot hash),
 * `count` how many times this walker has already barked in this context;
 * consecutive counts never repeat the same line back to back.
 */
export function pickBark(
  archetype: BarkArchetype,
  context: BarkContext,
  seed: number,
  count = 0,
  lang: BarkLanguage = 'pt',
): string {
  const pool = barkPool(archetype, context, lang)
  if (pool.length === 1) return pool[0]
  // O(1) for any count: a seeded permutation of the pool, walked cyclically.
  // Consecutive counts (including the wrap) always differ, and a hostile
  // count (NaN/Infinity/1e9 from a corrupt caller) cannot hang the frame
  // the way replaying the sequence from 0 could.
  const safeSeed = Number.isFinite(seed) ? seed | 0 : 0
  const safeCount = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0
  const order = pool.map((_, i) => i)
  for (let i = order.length - 1; i > 0; i--) {
    const j = hashPick(archetype, context + ':' + lang, safeSeed, i) % (i + 1)
    ;[order[i], order[j]] = [order[j], order[i]]
  }
  return pool[order[safeCount % order.length]]
}

export type BarkMood = 'pleased' | 'neutral' | 'annoyed' | 'offended'

export interface BarkReaction {
  bark: string
  mood: BarkMood
  /** Suggested pedestrian state for the integrator's state machine. */
  state: 'greet' | 'annoyed' | 'ignore'
  /** Small reputation delta for the player, roughly -2..+1. */
  reputationDelta: number
}

/**
 * Pure greet/insult reaction. `temperament` is the walker's seeded
 * disposition in [-1, 1] (grumpy..warm); the seed/count pair picks the line
 * and a small deterministic jitter so identical temperaments still vary.
 */
export function reactToPlayer(
  archetype: BarkArchetype,
  kind: 'greet' | 'insult',
  temperament: number,
  seed: number,
  count = 0,
  lang: BarkLanguage = 'pt',
): BarkReaction {
  const t = Math.max(-1, Math.min(1, Number.isFinite(temperament) ? temperament : 0))
  const jitter = (hashPick(archetype, kind, Number.isFinite(seed) ? seed : 0, Number.isFinite(count) ? count : 0) % 1000) / 1000 - 0.5
  if (kind === 'greet') {
    const warmth = t + jitter * 0.4
    if (warmth < -0.55)
      return {
        bark: pickBark(archetype, 'ambient', seed, count, lang),
        mood: 'neutral',
        state: 'ignore',
        reputationDelta: 0,
      }
    return {
      bark: pickBark(archetype, 'greeted', seed, count, lang),
      mood: warmth > 0.25 ? 'pleased' : 'neutral',
      state: 'greet',
      reputationDelta: warmth > 0.25 ? 1 : 0,
    }
  }
  const offence = 0.6 - t * 0.4 + jitter * 0.3
  if (offence < 0.35)
    return {
      bark: pickBark(archetype, 'ambient', seed, count, lang),
      mood: 'neutral',
      state: 'ignore',
      reputationDelta: 0,
    }
  return {
    bark: pickBark(archetype, 'insulted', seed, count, lang),
    mood: offence > 0.85 ? 'offended' : 'annoyed',
    state: 'annoyed',
    reputationDelta: offence > 0.85 ? -2 : -1,
  }
}
