// Finds regular expressions that can take exponential time, by reading them: nothing is run.
//
// The danger is a repeated group with a repeat inside, such as (a+)+, where one text can be split in many ways. It is
// harmless when each round has to contain a character that nothing else in the group accepts: (/[a-z]+)* can only be split at
// its slashes. A group without such a character is refused, so a harmless pattern may be refused too. Not covered: overlapping choices with no
// repeat inside, such as (a|aa)+.

/** Turns a pattern into { type: 'group', alternatives: [[atom]] }. Atoms: char, class (a test for one character), group, none. */
function parse(pattern) {
  let at = 0;

  const escaped = () => {
    const char = pattern[++at];
    at += 1;
    if (char === 'u') {
      const code = Number.parseInt(pattern.slice(at, at + 4), 16);
      at += 4;
      return { type: 'char', char: String.fromCodePoint(code) };
    }
    // \d, \w, \s and the like: taken as accepting everything, which is the careful reading.
    if (/[a-z]/i.test(char)) return { type: 'class', accepts: () => true };
    return { type: 'char', char };
  };

  const characterClass = () => {
    at += 1;
    const negated = pattern[at] === '^';
    if (negated) at += 1;
    const ranges = [];
    let any = false;
    const one = () => {
      if (pattern[at] !== '\\') return pattern[at++];
      const atom = escaped();
      if (atom.type === 'class') any = true;
      return atom.char ?? '';
    };
    while (at < pattern.length && pattern[at] !== ']') {
      const from = one();
      let to = from;
      if (pattern[at] === '-' && pattern[at + 1] !== ']') {
        at += 1;
        to = one();
      }
      ranges.push([from, to]);
    }
    at += 1;
    const accepts = (char) => any || ranges.some(([from, to]) => char >= from && char <= to) !== negated;
    return { type: 'class', accepts };
  };

  const quantifier = () => {
    const bounds = /^(?:[*+?]|\{(\d+)(?:(,)(\d*))?\})\??/.exec(pattern.slice(at, at + 20));
    if (!bounds) return { min: 1, max: 1 };
    at += bounds[0].length;
    const [text, min, comma, max] = bounds;
    if (min !== undefined) return { min: Number(min), max: max ? Number(max) : comma ? Infinity : Number(min) };
    return { min: text[0] === '+' ? 1 : 0, max: text[0] === '?' ? 1 : Infinity };
  };

  const group = () => {
    const alternatives = [[]];
    while (at < pattern.length && pattern[at] !== ')') {
      const char = pattern[at];
      if (char === '|') {
        alternatives.push([]);
        at += 1;
        continue;
      }
      let atom;
      if (char === '\\') atom = escaped();
      else if (char === '[') atom = characterClass();
      else if (char === '(') {
        at += 1;
        const look = /^\?(?:<?[=!])/.exec(pattern.slice(at, at + 4));
        const head = /^\?(?::|<?[=!]|<\w+>)/.exec(pattern.slice(at, at + 80));
        at += head?.[0].length ?? 0;
        atom = group();
        at += 1;
        if (look) atom.look = true;
      } else {
        at += 1;
        if (char === '^' || char === '$') atom = { type: 'none' };
        else atom = char === '.' ? { type: 'class', accepts: () => true } : { type: 'char', char };
      }
      alternatives.at(-1).push({ ...atom, ...quantifier() });
    }
    return { type: 'group', alternatives };
  };

  return group();
}

const inside = (group) => group.alternatives.flat().flatMap((atom) => (atom.type === 'group' ? [atom, ...inside(atom)] : [atom]));

/** Does every way through these alternatives need a character that only its own place in the group accepts? */
function separated(alternatives, others) {
  return alternatives.every((sequence) => sequence.some((atom) => {
    if (atom.min < 1 || atom.look) return false;
    if (atom.type === 'group') return separated(atom.alternatives, others);
    return atom.type === 'char' && !others.some((other) => (other.type === 'class' ? other.accepts(atom.char) : other.char === atom.char));
  }));
}

function harmless(group) {
  const atoms = inside(group);
  const repeats = (atom) => atom.max === Infinity;
  if (!atoms.some(repeats)) return true;
  const repeated = new Set(atoms.filter((atom) => repeats(atom)).flatMap((atom) => (atom.type === 'group' ? inside(atom) : [atom])));
  const others = atoms.filter((atom) => atom.type === 'class' || (atom.type === 'char' && repeated.has(atom)));
  // An alternative that is one fixed-length atom, such as the class in ([a-z]|\$\{[a-z]+\})+, needs no character of its own.
  const variable = group.alternatives.filter((sequence) => sequence.some((atom) => atom.max !== atom.min || atom.type === 'group'));
  return separated(variable, others);
}

/** True when the pattern has a repeated group that could be split in exponentially many ways. */
export function canExplode(pattern) {
  return inside(parse(pattern)).some((atom) => atom.type === 'group' && atom.max > 1 && !harmless(atom));
}
