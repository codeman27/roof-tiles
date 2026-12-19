const SUFFIXES = {
  noun: [["s", ""], ["ses", "s"], ["xes", "x"], ["zes", "z"], ["ches", "ch"], ["shes", "sh"], ["men", "man"], ["ies", "y"]],
  verb: [["s", ""], ["ies", "y"], ["es", "e"], ["es", ""], ["ed", "e"], ["ed", ""], ["ing", "e"], ["ing", ""]],
  adjective: [["er", ""], ["est", ""], ["er", "e"], ["est", "e"]]
};

export function findDefinitions(dictionary, word) {
  const spelling = word.toLowerCase();
  if (Object.hasOwn(dictionary, spelling)) return [{ word: spelling, entries: dictionary[spelling] }];
  const matches = new Map();
  for (const [part, rules] of Object.entries(SUFFIXES)) {
    for (const [suffix, replacement] of rules) {
      if (!spelling.endsWith(suffix)) continue;
      const base = spelling.slice(0, -suffix.length) + replacement;
      if (!Object.hasOwn(dictionary, base)) continue;
      const entries = dictionary[base].filter(([entryPart]) => entryPart === part);
      if (entries.length) matches.set(base, [...(matches.get(base) || []), ...entries]);
    }
  }
  return [...matches].map(([word, entries]) => ({ word, entries }));
}

export function findWiktionaryDefinitions(dictionary, word) {
  const spelling = word.toLowerCase();
  if (Object.hasOwn(dictionary.entries, spelling)) {
    return [{ word: spelling, entries: dictionary.entries[spelling] }];
  }
  if (Object.hasOwn(dictionary.forms, spelling)) {
    return dictionary.forms[spelling].map(lemma => ({ word: lemma, entries: dictionary.entries[lemma] }));
  }
  return findDefinitions(dictionary.entries, spelling);
}
