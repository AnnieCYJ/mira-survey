/**
 * navRef —— 全局导航引用（真机自测/深链用）
 * ★ 2026-11-30：配合 AuthGate 的隐藏深链 miraringfashion://dev/meditation（稳定睡眠页）、
 *   miraringfashion://dev/aimeditate（AI 冥想页）。华为真机上部分 RN Pressable 卡片
 *   对 adb input tap 合成点击不响应，深链是可靠的自动化测试入口。
 *   不影响正常用户（需手动 adb 发深链才会触发）。
 */
import { createNavigationContainerRef } from '@react-navigation/native';
import type { RootStackParamList } from './RootStackNavigator';

export const navRef = createNavigationContainerRef<RootStackParamList>();
