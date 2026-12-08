import type { AiCostLog, PlanId } from '@manga/shared';
import type { SeriesMemoryStore } from '@manga/series-memory';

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

/** Propriétaire des séries : la mémoire de série (@manga/series-memory) ne connaît pas les utilisateurs. */
export interface SeriesOwnerRepository {
  add(userId: string, seriesId: string): Promise<void>;
  owns(userId: string, seriesId: string): Promise<boolean>;
  listIds(userId: string): Promise<string[]>;
}

export interface ChapterEntry {
  source: string;
  translation: string;
  sourceLang: string;
}

/** Page déjà traduite d'un chapitre (contexte des pages suivantes). */
export interface ChapterPageRecord {
  seriesId: string | null;
  chapterId: string;
  /** Position dans le chapitre (ordre de traduction, 0 = première). */
  pageIndex: number;
  /** Dans l'ordre de lecture. */
  entries: ChapterEntry[];
  createdAt: Date;
}

export interface ChapterPageRepository {
  /** Les `limit` dernières pages du chapitre de l'utilisateur, de la plus ancienne à la plus récente. */
  list(userId: string, seriesId: string | null, chapterId: string, limit: number): Promise<ChapterPageRecord[]>;
  /** Ajoute une page au chapitre (index = nombre de pages déjà enregistrées). */
  append(userId: string, seriesId: string | null, chapterId: string, entries: ChapterEntry[], now: Date): Promise<void>;
  /** Toutes les pages de l'utilisateur (export RGPD). */
  listForUser(userId: string): Promise<ChapterPageRecord[]>;
  deleteForSeries(seriesId: string): Promise<void>;
}

export interface Store {
  users: UserRepository;
  sessions: SessionRepository;
  quotas: QuotaRepository;
  costs: CostLogRepository;
  seriesOwners: SeriesOwnerRepository;
  chapterPages: ChapterPageRepository;
  /** Mémoire de série (personnages, glossaire, expressions) ; l'accès par utilisateur passe par `seriesOwners`. */
  seriesMemory: SeriesMemoryStore;
  close(): Promise<void>;
}
