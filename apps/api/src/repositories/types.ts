import type { AiCostLog, PlanId } from '@manga/shared';

export interface UserRecord {
  id: string;
  email: string;
  passwordHash: string;
  plan: PlanId;
  /** Pages achetées en packs, consommées après épuisement du quota de période. */
  credits: number;
  termsAcceptedAt: Date;
  termsVersion: string;
  createdAt: Date;
}

export interface NewUser {
  email: string;
  passwordHash: string;
  termsAcceptedAt: Date;
  termsVersion: string;
}

export interface UserRepository {
  /** Lève EmailTakenError si l'email existe déjà. */
  create(input: NewUser): Promise<UserRecord>;
  findByEmail(email: string): Promise<UserRecord | undefined>;
  findById(id: string): Promise<UserRecord | undefined>;
  /** Supprime l'utilisateur et toutes ses données (sessions, quotas, journal de coûts). */
  delete(id: string): Promise<void>;
  addCredits(id: string, pages: number): Promise<void>;
}

export interface SessionRepository {
  create(tokenHash: string, userId: string, expiresAt: Date): Promise<void>;
  findUserId(tokenHash: string, now: Date): Promise<string | undefined>;
  delete(tokenHash: string): Promise<void>;
}

export type ConsumeSource = 'plan' | 'credit';

export interface QuotaRepository {
  /**
   * Consomme une page de façon ATOMIQUE : d'abord le quota de période
   * (si pagesUsed < planLimit), sinon un crédit. Renvoie null si tout est épuisé.
   */
  consumePage(userId: string, periodStart: string, planLimit: number): Promise<ConsumeSource | null>;
  /** Restitue une page précédemment consommée (échec du pipeline). */
  refundPage(userId: string, periodStart: string, source: ConsumeSource): Promise<void>;
  pagesUsed(userId: string, periodStart: string): Promise<number>;
}

export interface NewCostLog {
  userId: string;
  provider: string;
  model: string;
  inputUnits: number;
  outputUnits: number;
  costMicroEur: number;
  createdAt: Date;
}

export interface CostLogRepository {
  add(entry: NewCostLog): Promise<AiCostLog>;
  /** Plus récents d'abord. */
  listForUser(userId: string, limit: number): Promise<AiCostLog[]>;
  totalMicroEur(userId: string): Promise<number>;
}

export interface Store {
  users: UserRepository;
  sessions: SessionRepository;
  quotas: QuotaRepository;
  costs: CostLogRepository;
  close(): Promise<void>;
}
