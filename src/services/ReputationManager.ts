/**
 * Reputation Manager - Intelligent SMTP selection based on performance metrics
 * 
 * Features:
 * - Track deliverability rates per SMTP
 * - Weighted selection based on reputation score
 * - Automatic cooling period for degraded servers
 * - Real-time performance analytics
 */

import type { SMTPConfig } from '../types';
import { logger } from '../utils/logger';

// ============================================
// Types
// ============================================

export interface SMTPReputation {
  smtpId: string;
  totalSent: number;
  totalDelivered: number;
  totalBounced: number;
  totalComplaints: number;
  reputationScore: number; // 0-100
  avgDeliveryTimeMs: number;
  lastUsedAt: Date | null;
  consecutiveSuccesses: number;
  consecutiveFailures: number;
  status: 'healthy' | 'degraded' | 'cooling';
  coolingUntil: Date | null;
}

export interface RoutingDecision {
  smtp: SMTPConfig;
  reason: string;
  score: number;
}

// ============================================
// Reputation Manager
// ============================================

export class ReputationManager {
  private reputations: Map<string, SMTPReputation> = new Map();
  private readonly COOLING_PERIOD_MS = 5 * 60 * 1000; // 5 minutes
  private readonly DEGRADED_THRESHOLD = 70; // Reputation score threshold
  private readonly RECOVERY_THRESHOLD = 85; // Score to recover from degraded

  constructor(smtpConfigs: SMTPConfig[]) {
    for (const config of smtpConfigs) {
      this.reputations.set(config.id, {
        smtpId: config.id,
        totalSent: 0,
        totalDelivered: 0,
        totalBounced: 0,
        totalComplaints: 0,
        reputationScore: 100, // Start with perfect score
        avgDeliveryTimeMs: 0,
        lastUsedAt: null,
        consecutiveSuccesses: 0,
        consecutiveFailures: 0,
        status: 'healthy',
        coolingUntil: null,
      });
    }

    logger.info(`ReputationManager initialized with ${smtpConfigs.length} SMTP servers`);
  }

  // ============================================
  // Smart Selection Algorithm
  // ============================================

  /**
   * Select best SMTP based on reputation score
   * Uses weighted random selection for fairness
   */
  selectSMTP(availableServers: SMTPConfig[]): RoutingDecision | null {
    const candidates = availableServers
      .map(smtp => ({
        smtp,
        reputation: this.reputations.get(smtp.id)!,
      }))
      .filter(({ reputation }) => this.isEligible(reputation));

    if (candidates.length === 0) {
      return null;
    }

    // Calculate weighted scores
    const weightedCandidates = candidates.map(({ smtp, reputation }) => {
      const score = this.calculateWeightedScore(reputation);
      return { smtp, reputation, score };
    });

    // Weighted random selection
    const totalWeight = weightedCandidates.reduce((sum, c) => sum + c.score, 0);
    let random = Math.random() * totalWeight;

    for (const candidate of weightedCandidates) {
      random -= candidate.score;
      if (random <= 0) {
        return {
          smtp: candidate.smtp,
          reason: this.getSelectionReason(candidate.reputation),
          score: candidate.score,
        };
      }
    }

    // Fallback to first candidate
    return {
      smtp: weightedCandidates[0].smtp,
      reason: 'fallback',
      score: weightedCandidates[0].score,
    };
  }

  /**
   * Check if SMTP is eligible for selection
   */
  private isEligible(reputation: SMTPReputation): boolean {
    // Check cooling period
    if (reputation.coolingUntil && new Date() < reputation.coolingUntil) {
      return false;
    }

    // Check degraded status
    if (reputation.status === 'cooling') {
      return false;
    }

    return true;
  }

  /**
   * Calculate weighted score for an SMTP
   */
  private calculateWeightedScore(reputation: SMTPReputation): number {
    let score = reputation.reputationScore;

    // Bonus for consecutive successes
    score += Math.min(reputation.consecutiveSuccesses * 2, 20);

    // Penalty for consecutive failures
    score -= reputation.consecutiveFailures * 5;

    // Bonus for time since last use (round-robin effect)
    if (reputation.lastUsedAt) {
      const timeSinceLastUse = Date.now() - reputation.lastUsedAt.getTime();
      const minutesSinceLastUse = timeSinceLastUse / 60000;
      score += Math.min(minutesSinceLastUse * 0.5, 10);
    }

    // Ensure minimum score
    return Math.max(score, 1);
  }

  private getSelectionReason(reputation: SMTPReputation): string {
    if (reputation.reputationScore >= 90) return 'high_reputation';
    if (reputation.consecutiveSuccesses > 5) return 'streak_bonus';
    if (!reputation.lastUsedAt) return 'unused';
    return 'weighted_selection';
  }

  // ============================================
  // Event Recording
  // ============================================

  recordSuccess(smtpId: string, deliveryTimeMs: number): void {
    const rep = this.reputations.get(smtpId);
    if (!rep) return;

    rep.totalSent++;
    rep.totalDelivered++;
    rep.consecutiveSuccesses++;
    rep.consecutiveFailures = 0;
    rep.lastUsedAt = new Date();

    // Update average delivery time
    if (rep.avgDeliveryTimeMs === 0) {
      rep.avgDeliveryTimeMs = deliveryTimeMs;
    } else {
      rep.avgDeliveryTimeMs = (rep.avgDeliveryTimeMs * 0.9) + (deliveryTimeMs * 0.1);
    }

    // Check for recovery from degraded
    if (rep.status === 'degraded' && this.calculateReputationScore(rep) >= this.RECOVERY_THRESHOLD) {
      rep.status = 'healthy';
      logger.info(`SMTP ${smtpId} recovered to healthy status`);
    }

    this.updateReputationScore(smtpId);
  }

  recordFailure(smtpId: string, errorType: 'bounce' | 'timeout' | 'auth' | 'network'): void {
    const rep = this.reputations.get(smtpId);
    if (!rep) return;

    rep.totalSent++;
    rep.consecutiveFailures++;
    rep.consecutiveSuccesses = 0;
    rep.lastUsedAt = new Date();

    // Different penalties for different error types
    const penalties: Record<string, number> = {
      bounce: 15,
      timeout: 10,
      auth: 20,
      network: 5,
    };

    const penalty = penalties[errorType] || 10;
    rep.reputationScore = Math.max(0, rep.reputationScore - penalty);

    // Check for degradation
    if (rep.reputationScore < this.DEGRADED_THRESHOLD) {
      if (rep.status !== 'degraded') {
        rep.status = 'degraded';
        logger.warn(`SMTP ${smtpId} degraded (score: ${rep.reputationScore})`);
      }
    }

    // Enter cooling after consecutive failures
    if (rep.consecutiveFailures >= 3) {
      this.putInCooling(smtpId);
    }

    this.updateReputationScore(smtpId);
  }

  recordBounce(smtpId: string, isHardBounce: boolean): void {
    const rep = this.reputations.get(smtpId);
    if (!rep) return;

    rep.totalBounced++;
    
    // Hard bounces are more damaging to reputation
    const penalty = isHardBounce ? 20 : 5;
    rep.reputationScore = Math.max(0, rep.reputationScore - penalty);

    logger.warn(`Bounce recorded for ${smtpId} (${isHardBounce ? 'hard' : 'soft'}), score: ${rep.reputationScore}`);
    this.updateReputationScore(smtpId);
  }

  recordComplaint(smtpId: string): void {
    const rep = this.reputations.get(smtpId);
    if (!rep) return;

    rep.totalComplaints++;
    rep.reputationScore = Math.max(0, rep.reputationScore - 30); // Severe penalty

    // Immediately put in cooling
    this.putInCooling(smtpId, 15 * 60 * 1000); // 15 minutes

    logger.error(`Complaint recorded for ${smtpId}, score: ${rep.reputationScore}`);
    this.updateReputationScore(smtpId);
  }

  // ============================================
  // Reputation Score Management
  // ============================================

  private updateReputationScore(smtpId: string): void {
    const rep = this.reputations.get(smtpId);
    if (!rep) return;

    rep.reputationScore = this.calculateReputationScore(rep);
  }

  private calculateReputationScore(rep: SMTPReputation): number {
    if (rep.totalSent === 0) return 100;

    const deliveryRate = rep.totalDelivered / rep.totalSent;
    const bounceRate = rep.totalBounced / rep.totalSent;
    const complaintRate = rep.totalComplaints / rep.totalSent;

    // Base score from delivery rate
    let score = deliveryRate * 100;

    // Penalties
    score -= bounceRate * 20;      // -20 points per 100% bounce rate
    score -= complaintRate * 50;   // -50 points per 100% complaint rate

    // Bonuses for streaks
    score += Math.min(rep.consecutiveSuccesses * 2, 20);

    return Math.max(0, Math.min(100, score));
  }

  putInCooling(smtpId: string, durationMs: number = this.COOLING_PERIOD_MS): void {
    const rep = this.reputations.get(smtpId);
    if (!rep) return;

    rep.status = 'cooling';
    rep.coolingUntil = new Date(Date.now() + durationMs);

    logger.warn(`SMTP ${smtpId} put in cooling for ${durationMs / 1000}s`);

    // Auto-recover after cooling period
    setTimeout(() => {
      this.recoverFromCooling(smtpId);
    }, durationMs);
  }

  private recoverFromCooling(smtpId: string): void {
    const rep = this.reputations.get(smtpId);
    if (!rep) return;

    rep.status = 'degraded';
    rep.coolingUntil = null;
    rep.consecutiveFailures = 0;

    logger.info(`SMTP ${smtpId} recovered from cooling`);
  }

  // ============================================
  // Queries
  // ============================================

  getReputation(smtpId: string): SMTPReputation | undefined {
    return this.reputations.get(smtpId);
  }

  getAllReputations(): SMTPReputation[] {
    return Array.from(this.reputations.values());
  }

  getBestSMTP(): string | null {
    let bestId: string | null = null;
    let bestScore = -1;

    for (const [id, rep] of this.reputations.entries()) {
      if (rep.status === 'healthy' && rep.reputationScore > bestScore) {
        bestScore = rep.reputationScore;
        bestId = id;
      }
    }

    return bestId;
  }

  // ============================================
  // Analytics
  // ============================================

  getAnalytics(): {
    overallHealth: number;
    activeServers: number;
    coolingServers: number;
    degradedServers: number;
    avgReputationScore: number;
  } {
    const reps = this.getAllReputations();
    const total = reps.length;

    if (total === 0) {
      return {
        overallHealth: 0,
        activeServers: 0,
        coolingServers: 0,
        degradedServers: 0,
        avgReputationScore: 0,
      };
    }

    const healthy = reps.filter(r => r.status === 'healthy').length;
    const cooling = reps.filter(r => r.status === 'cooling').length;
    const degraded = reps.filter(r => r.status === 'degraded').length;
    const avgScore = reps.reduce((sum, r) => sum + r.reputationScore, 0) / total;

    return {
      overallHealth: (healthy / total) * 100,
      activeServers: healthy,
      coolingServers: cooling,
      degradedServers: degraded,
      avgReputationScore: Math.round(avgScore),
    };
  }
}

export default ReputationManager;
