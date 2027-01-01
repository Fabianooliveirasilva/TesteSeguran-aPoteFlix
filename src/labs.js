export const LAB_FLAGS = {
  'mass-assignment': 'LAB_MASS_ASSIGNMENT',
  'match-replace': 'LAB_MATCH_REPLACE',
  'excessive-data': 'LAB_EXCESSIVE_DATA',
  'race-condition': 'LAB_RACE_CONDITION',
};

export const LAB_USAGE = 'Informe mass-assignment, match-replace, excessive-data ou race-condition.';

// Só o argumento --lab liga uma falha. Variáveis LAB_* herdadas do terminal são descartadas.
export function applyLabMode(args, env) {
  const option = args.find((arg) => arg.startsWith('--lab='));
  const lab = option ? option.slice('--lab='.length) : null;
  if (lab !== null && !Object.hasOwn(LAB_FLAGS, lab)) throw new Error(LAB_USAGE);

  const ignored = [];
  for (const [name, flag] of Object.entries(LAB_FLAGS)) {
    if (env[flag] === 'true' && name !== lab) ignored.push(flag);
    delete env[flag];
  }
  if (lab) env[LAB_FLAGS[lab]] = 'true';
  return { lab, ignored };
}
