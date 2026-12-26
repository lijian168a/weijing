/**
 * 猞猁专属规则 v2（新设计 · 无旧 EcoWorld 基线 · 待试玩确认）
 *
 * 设计方向：独居伏击型猫科——白天休息、夜间更积极；扑击不是必中；
 * 进食速率介于狐与狼之间；夜间小睡（doze）比白天 rest 短，并回一点能量。
 *
 * 这些数值不是旧规则移植；与旧三只的 golden 无关。可继续按试玩调。
 */
export const LYNX_RULES_V2 = {
  /** 扑击基础命中率（比狐 0.66 更稳；夜间 +0.06） */
  pounceBase: 0.72,
  pounceAlertPenalty: 0.12,       // 目标已警觉（alertT>0）
  pounceLowStaminaBonus: 0.08,    // 目标 stamina<25
  pounceNightBonus: 0.06,         // 夜间（isNightAt）
  pounceClampMin: 0.40,
  pounceClampMax: 0.88,
  pounceCooldown: 2.0,            // 扑空后的冷却（旧狐 2.2）

  /** 进食：介于狐（14 咬 / +21）与狼（17 咬 / +24）之间 */
  biteRate: 15,
  feedGain: 22,
  feedWaterGain: 2,
  carcassReach: 1.15,
  carcassNoticeRadius: 12,

  /** 夜间小睡（doze）：7s，结束 +8 energy；冷却 30s；仅夜间 */
  dozeSeconds: 7,
  dozeEnergyGain: 8,
  dozeCooldown: 30,
  dozeMinEnergy: 35,
  dozeMinWater: 30,
  dozeMaxStress: 50,
  dozePreyClearRadius: 8,
} as const;

/** 猞猁扑击命中率：0.72 − 警觉 0.12 + 低体力 0.08 + 夜间 0.06，clamp [0.40, 0.88]。 */
export function lynxPounceChance(preyAlertT: number, preyStamina: number, atNight: boolean): number {
  let c = LYNX_RULES_V2.pounceBase;
  if (preyAlertT > 0) c -= LYNX_RULES_V2.pounceAlertPenalty;
  if (preyStamina < 25) c += LYNX_RULES_V2.pounceLowStaminaBonus;
  if (atNight) c += LYNX_RULES_V2.pounceNightBonus;
  return Math.max(LYNX_RULES_V2.pounceClampMin, Math.min(LYNX_RULES_V2.pounceClampMax, c));
}
