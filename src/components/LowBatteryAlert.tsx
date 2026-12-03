import { useEffect, useRef } from 'react';
import { Alert } from 'react-native';
import useRingState from '../hooks/useRingState';

/**
 * ★ 2026-12-03（用户：「快没有电的时候，比如剩 10%、5%，我觉得可以弹一个提醒」）
 * 低电量全局提醒：戒指电量降到 10% / 5% 时弹系统级 Alert（任何页面都能看到）。
 *
 * 设计要点：
 * - 只监听 RingState.battery（60s 轮询刷新），BLE 层零改动，改动面最小。
 * - 每个档位「每个充电周期只提醒一次」：降到阈值以下的下降沿触发一次；
 *   电量回升超过该阈值（充上电了）才解锁，避免每 60s 轮询重复骚扰。
 * - App 冷启动时电量已低于阈值（如摘下来放了一夜）也会立即提醒一次——
 *   用户应该知道戒指快没电了，这是符合意图的。
 * - 文案口径：只陈述事实（会断连、暂停同步），不吓人、不推销充电行为。
 */

const LEVELS = [10, 5] as const; // 从低到高：0-5% 弹 5 档，6-10% 弹 10 档
const COOLDOWN_MS = 30 * 60 * 1000; // ★ 同档位两次提醒最小间隔 30 分钟（BLE 读数抖动防骚扰）

const ALERT_TEXT: Record<number, { title: string; msg: string }> = {
  5: {
    title: '戒指电量只剩约 5%',
    msg: '马上会断开连接。放回充电盒几分钟就能恢复，戴上后数据会继续同步。',
  },
  10: {
    title: '戒指电量约 10%',
    msg: '快没电了，建议尽快放回充电盒。电量耗尽后会断开连接、暂停数据同步。',
  },
};

export default function LowBatteryAlert() {
  const ring = useRingState();
  // 已提醒的档位（本充电周期内）；明显回升（>档位+5%）才解锁
  const warnedRef = useRef<Set<number>>(new Set());
  // 各档位上次提醒时间（30 分钟冷却）
  const lastAlertAtRef = useRef<Map<number, number>>(new Map());
  const alertingRef = useRef(false);

  useEffect(() => {
    const pct = ring.battery;
    if (pct == null || !Number.isFinite(pct)) return;
    if (alertingRef.current) return; // 上一条还没点掉，不叠加弹窗

    // ★ 2026-12-03 真机验收补丁（BLE 读数抖动防骚扰）：
    //   解锁需要「明显回升」（> 档位 + 5%），纯阈值边缘抖动（如 9↔11）不重复弹；
    //   另加同档位 30 分钟冷却，双保险。
    const now = Date.now();
    for (const lv of LEVELS) {
      if (pct > lv + 5 && warnedRef.current.has(lv)) warnedRef.current.delete(lv);
    }

    // 找出当前命中且未提醒过的最低档（最紧急优先）
    const hits = LEVELS.filter(
      (lv) => pct <= lv && !warnedRef.current.has(lv) && now - (lastAlertAtRef.current.get(lv) ?? 0) > COOLDOWN_MS,
    );
    if (hits.length === 0) return;
    const level = Math.min(...hits);
    hits.forEach((lv) => {
      warnedRef.current.add(lv);
      lastAlertAtRef.current.set(lv, now);
    });

    const text = ALERT_TEXT[level];
    alertingRef.current = true;
    // ★ 2026-12-03 真机验证发现：Android 上 BACK 键/点外部可关闭 Alert 但不触发
    //   onPress → alertingRef 永远 true → 之后所有低电量提醒被静默死锁。
    //   设 cancelable:false 强制用户点「知道了」，保证 alertingRef 一定被重置。
    Alert.alert(
      text.title,
      text.msg,
      [
        {
          text: '知道了',
          onPress: () => {
            alertingRef.current = false;
          },
        },
      ],
      { cancelable: false },
    );
  }, [ring.battery]);

  return null;
}
