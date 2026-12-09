import { parseArgs } from 'node:util';
import { isTargetLanguage, type TargetLanguageCode } from '@manga/pipeline';
import { DEFAULT_MAX_COST_MICROEUR } from '../guard.js';

export interface CliOptions {
  model?: string;
  /** Langue cible (défaut fr). */
  target: TargetLanguageCode;
  baseUrl?: string;
  maxCostMicroEur: number;
  apiKeyFromProxy: boolean;
  dryRun: boolean;
  out?: string;
}

export function parseCliArgs(argv: string[]): CliOptions {
  const { values } = parseArgs({
    args: argv,
    options: {
      model: { type: 'string' },
      target: { type: 'string' },
      'base-url': { type: 'string' },
      'max-cost-microeur': { type: 'string' },
      'api-key-from-proxy': { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
      out: { type: 'string' },
    },
  });
  let max = DEFAULT_MAX_COST_MICROEUR;
  if (values['max-cost-microeur'] !== undefined) {
    max = Number(values['max-cost-microeur']);
    // Le plafond ne peut pas dépasser 1 EUR : c'est le plafond du lot.
    if (!Number.isInteger(max) || max < 0 || max > DEFAULT_MAX_COST_MICROEUR) {
      throw new RangeError(`--max-cost-microeur doit être un entier entre 0 et ${DEFAULT_MAX_COST_MICROEUR}`);
    }
  }
  const target = values.target ?? 'fr';
  if (!isTargetLanguage(target)) throw new RangeError(`--target : langue cible non supportée « ${target} »`);
  return {
    target,
    ...(values.model ? { model: values.model } : {}),
    ...(values['base-url'] ? { baseUrl: values['base-url'] } : {}),
    maxCostMicroEur: max,
    apiKeyFromProxy: values['api-key-from-proxy'] ?? false,
    dryRun: values['dry-run'] ?? false,
    ...(values.out ? { out: values.out } : {}),
  };
}

/**
 * Clé lue uniquement dans l'environnement fourni (même convention que `pipeline:snapshot`) ; jamais écrite
 * ni journalisée. `env` est un paramètre pour que les tests n'aillent jamais lire `process.env`.
 */
export function resolveApiKey(env: Readonly<Record<string, string | undefined>>, apiKeyFromProxy: boolean): string | undefined {
  const envKey = (env['ANTHROPIC_API_KEY'] || env['CLAUDE_API_KEY'] || '').trim();
  if (envKey !== '') return envKey;
  return apiKeyFromProxy ? 'proxy-injected' : undefined;
}
