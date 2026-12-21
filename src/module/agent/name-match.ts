export type NameMatch = 'exact' | 'similar';

interface Named {
  name?: string | null;
  lastName?: string | null;
  nickname?: string | null;
}

/** Parecido mínimo (0 a 1) que tiene que tener cada palabra buscada. */
const MIN_SIMILARITY = 0.6;
/** Parecido de una palabra para ofrecer a alguien aunque otra no coincida. */
const STRONG_SIMILARITY = 0.85;
/** Parecido que se da a dos palabras que suenan igual ("Catherine", "Kathryn"):
 * alcanza para ofrecerla, pero no le gana a un error de tipeo de una letra. */
const SOUNDS_ALIKE = 0.7;

function words(value?: string | null): string[] {
  return (value ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/** Cantidad de errores de tipeo; dos letras intercambiadas cuentan como uno. */
function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [
    i,
    ...Array<number>(b.length).fill(0),
  ]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;

  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(
        d[i - 1][j] + 1,
        d[i][j - 1] + 1,
        d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[a.length][b.length];
}

/**
 * Cómo suena una palabra en inglés, aproximado: unifica las grafías que suenan
 * igual y deja la primera letra y las consonantes ("catherine" y "kathryn" dan "ktrn").
 */
function soundKey(word: string): string {
  const s = word
    .replace(/ph/g, 'f')
    .replace(/ck/g, 'k')
    .replace(/th/g, 't')
    .replace(/sch/g, 'sk')
    .replace(/[cs]h/g, 'x')
    .replace(/c(?=[eiy])/g, 's')
    .replace(/[cq]/g, 'k')
    .replace(/x/g, 'ks')
    .replace(/z/g, 's')
    .replace(/(.)\1+/g, '$1');
  return s[0] + s.slice(1).replace(/[aeiouyhw]/g, '');
}

function similarity(query: string, candidate: string): number {
  if (query === candidate) return 1;
  // "Rob" -> "Robert"
  if (query.length >= 3 && candidate.startsWith(query)) return 0.9;
  const spelled =
    1 -
    editDistance(query, candidate) / Math.max(query.length, candidate.length);
  const key = soundKey(query);
  const soundsAlike =
    query.length >= 4 && key.length >= 3 && key === soundKey(candidate);
  return soundsAlike ? Math.max(spelled, SOUNDS_ALIKE) : spelled;
}

/**
 * Busca por nombre, apellido y apodo. Es "exact" si todas las palabras buscadas
 * están tal cual en la persona (sin importar orden, mayúsculas ni acentos) y
 * "similar" si todas se parecen a alguna. Las exactas van primero.
 * Si nadie se parece en todas las palabras, ofrece como "similar" a quien coincide
 * bien en alguna: en un audio suele entenderse mal una de las palabras
 * ("Rainbow bin" por "Raymond Binge").
 */
export function rankByName<T extends Named>(
  people: T[],
  query: string,
): { person: T; match: NameMatch; score: number }[] {
  const queryWords = words(query);
  if (queryWords.length === 0) return [];

  const scored = people.map((person) => {
    const personWords = [
      ...words(person.name),
      ...words(person.lastName),
      ...words(person.nickname),
    ];
    const scores = queryWords.map((q) =>
      Math.max(0, ...personWords.map((w) => similarity(q, w))),
    );
    const worst = Math.min(...scores);
    const strong = queryWords.some(
      (q, i) => q.length >= 3 && scores[i] >= STRONG_SIMILARITY,
    );
    const score = scores.reduce((a, b) => a + b, 0) / scores.length;
    const match: NameMatch = worst === 1 ? 'exact' : 'similar';
    return { person, match, score, worst, strong };
  });

  let found = scored.filter(({ worst }) => worst >= MIN_SIMILARITY);
  if (found.length === 0 && queryWords.length > 1) {
    found = scored
      .filter(({ strong }) => strong)
      .map((r) => ({ ...r, match: 'similar' as NameMatch }));
  }

  return found
    .sort((a, b) => b.score - a.score)
    .map(({ person, match, score }) => ({ person, match, score }));
}
