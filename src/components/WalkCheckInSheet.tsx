/**
 * WalkCheckInSheet —— 目的地打卡弹层（2026-12-06，用户反馈）。
 *
 * 用户原话：「到了目的地其实有一个打卡的东西可以加上，比方说拍照上传，
 *   可以记个笔记，然后「已经来这儿打卡」之类的。」
 *
 * 用法：<WalkCheckInSheet visible place address onClose onSaved />
 *   - 拍照 / 相册选图（ImagePicker，拍照前挂起端侧模型腾内存，防相机缓冲区分配失败崩溃）
 *   - 写一句话笔记（可空）
 *   - 保存 → addWalkCheckIn（照片只存文件名，路径重建）
 *   - 保存后回调 onSaved，由父级显示「已经来这儿打卡」并给日历入口
 *
 * 品牌口径：只记录「你来过这里」，不评分、不做认知反馈。
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, Modal, Image, TextInput,
  ScrollView, ActivityIndicator, Alert, KeyboardAvoidingView, Platform,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { theme } from '../theme/theme';
import { suspendModel, resumeModel, releaseLlama, warmupModel } from '../ai/model';
import {
  addWalkCheckIn, saveWalkCheckInPhoto, photoUriOf, checkInsOn, walkDayKeyOf,
} from '../data/walkCheckInStore';

type Props = {
  visible: boolean;
  place: string;
  address?: string | null;
  lat: number;
  lon: number;
  distanceM: number;
  elapsedSec: number;
  loop: boolean;
  onClose: () => void;
  onSaved: () => void;
};

export default function WalkCheckInSheet({
  visible, place, address, lat, lon, distanceM, elapsedSec, loop, onClose, onSaved,
}: Props) {
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [picking, setPicking] = useState(false);
  const modelHeldRef = useRef(false);

  // 打开时准备相机内存：挂起 + 释放端侧模型（铁律：不释放拍照会永不返回）
  useEffect(() => {
    if (!visible) return;
    suspendModel();
    modelHeldRef.current = true;
    void releaseLlama().catch(() => {});
    return () => {
      if (modelHeldRef.current) {
        modelHeldRef.current = false;
        resumeModel();
        warmupModel();
      }
    };
  }, [visible]);

  const pick = useCallback(async (useCamera: boolean) => {
    if (picking) return;
    setPicking(true);
    try {
      const perm = useCamera
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        Alert.alert('需要权限', useCamera ? '请在系统设置里允许使用相机' : '请在系统设置里允许访问相册');
        return;
      }
      const res = useCamera
        ? await ImagePicker.launchCameraAsync({ quality: 0.7, base64: false, exif: false, allowsEditing: false })
        : await ImagePicker.launchImageLibraryAsync({ quality: 0.7, base64: false, exif: false, allowsEditing: false });
      if (!res.canceled && res.assets?.[0]?.uri) setPhotoUri(res.assets[0].uri);
    } catch (e) {
      console.warn('[WalkCheckIn] pick failed', String(e));
      Alert.alert('出错了', '读取照片失败，请重试');
    } finally {
      setPicking(false);
    }
  }, [picking]);

  const save = useCallback(async () => {
    if (saving) return;
    setSaving(true);
    try {
      let photoName: string | undefined;
      if (photoUri) photoName = await saveWalkCheckInPhoto(photoUri);
      await addWalkCheckIn({
        place,
        address: address || undefined,
        note: note.trim(),
        photoName,
        lat, lon, distanceM, elapsedSec, loop,
      });
      setPhotoUri(null);
      setNote('');
      onSaved();
    } catch (e) {
      console.warn('[WalkCheckIn] save failed', String(e));
      Alert.alert('没保存上', '再试一次就好');
    } finally {
      setSaving(false);
    }
  }, [saving, photoUri, note, place, address, lat, lon, distanceM, elapsedSec, loop, onSaved]);

  if (!visible) return null;

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView
        style={styles.scrim}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.sheet}>
          <View style={styles.handle} />
          <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <Text style={styles.title}>在这里打卡</Text>
            <Text style={styles.sub}>{place}{address ? ` · ${address}` : ''}</Text>

            {/* 照片区 */}
            {photoUri ? (
              <View style={styles.photoWrap}>
                <Image source={{ uri: photoUri }} style={styles.photo} resizeMode="cover" />
                <TouchableOpacity style={styles.photoChange} onPress={() => setPhotoUri(null)}>
                  <Text style={styles.photoChangeTxt}>换一张</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <View style={styles.photoBtns}>
                <TouchableOpacity style={styles.photoBtn} disabled={picking} onPress={() => pick(true)}>
                  <Text style={styles.photoBtnIcon}>⊙</Text>
                  <Text style={styles.photoBtnTxt}>{picking ? '打开中…' : '拍张照'}</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.photoBtn} disabled={picking} onPress={() => pick(false)}>
                  <Text style={styles.photoBtnIcon}>▧</Text>
                  <Text style={styles.photoBtnTxt}>从相册选</Text>
                </TouchableOpacity>
              </View>
            )}

            {/* 笔记 */}
            <Text style={styles.label}>写点什么（可不写）</Text>
            <TextInput
              style={styles.input}
              value={note}
              onChangeText={setNote}
              placeholder="今天走到这儿，看到了什么"
              placeholderTextColor="rgba(255,255,255,0.45)"
              multiline
              maxLength={200}
              textAlignVertical="top"
            />

            {/* 打卡事实：距离 / 用时，不做评分 */}
            <View style={styles.factRow}>
              <Text style={styles.fact}>走过 {distanceM >= 1000 ? `${(distanceM / 1000).toFixed(1)} km` : `${Math.round(distanceM)} m`}</Text>
              <Text style={styles.factDot}>·</Text>
              <Text style={styles.fact}>用时 {String(Math.floor(elapsedSec / 60)).padStart(2, '0')}:{String(elapsedSec % 60).padStart(2, '0')}</Text>
            </View>

            <View style={styles.actions}>
              <TouchableOpacity style={styles.ghost} onPress={onClose} activeOpacity={0.8}>
                <Text style={styles.ghostTxt}>先不打卡</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.solid} onPress={save} disabled={saving} activeOpacity={0.85}>
                {saving ? <ActivityIndicator color="#1B2240" size="small" /> : <Text style={styles.solidTxt}>留下这一站</Text>}
              </TouchableOpacity>
            </View>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(4,18,38,0.62)' },
  sheet: {
    backgroundColor: '#0A294F',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    borderColor: theme.colors.cardBorder,
    paddingHorizontal: theme.sp(5),
    paddingTop: theme.sp(2),
    paddingBottom: theme.sp(8),
    maxHeight: '88%',
  },
  handle: {
    alignSelf: 'center', width: 38, height: 4, borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.28)', marginBottom: theme.sp(4),
  },
  title: { color: theme.colors.textWhite, fontSize: theme.fontSize.h2, fontWeight: theme.weight.semibold as any },
  sub: { color: theme.colors.textSub, fontSize: theme.fontSize.sm, marginTop: theme.sp(1), marginBottom: theme.sp(4) },
  photoBtns: { flexDirection: 'row', gap: theme.sp(3), marginBottom: theme.sp(5) },
  photoBtn: {
    flex: 1, alignItems: 'center', justifyContent: 'center',
    paddingVertical: theme.sp(7), borderRadius: theme.radius.card,
    backgroundColor: theme.colors.cardBg, borderWidth: 1, borderColor: theme.colors.cardBorder,
  },
  photoBtnIcon: { color: theme.colors.accentText, fontSize: theme.sp(8) },
  photoBtnTxt: { color: theme.colors.textWhite, fontSize: theme.fontSize.card, marginTop: theme.sp(2) },
  photoWrap: { position: 'relative', marginBottom: theme.sp(5) },
  photo: { width: '100%', height: theme.sp(56), borderRadius: theme.radius.card },
  photoChange: {
    position: 'absolute', top: theme.sp(2), right: theme.sp(2),
    paddingHorizontal: theme.sp(3), paddingVertical: theme.sp(1.5),
    borderRadius: theme.radius.pill, backgroundColor: 'rgba(4,18,38,0.66)',
  },
  photoChangeTxt: { color: theme.colors.textWhite, fontSize: theme.fontSize.sm },
  label: { color: theme.colors.textSub, fontSize: theme.fontSize.sm, marginBottom: theme.sp(2) },
  input: {
    minHeight: theme.sp(24), borderRadius: theme.radius.card,
    backgroundColor: theme.colors.cardBgSoft, borderWidth: 1, borderColor: theme.colors.cardBorder,
    color: theme.colors.textWhite, fontSize: theme.fontSize.card,
    paddingHorizontal: theme.sp(4), paddingVertical: theme.sp(3), lineHeight: theme.sp(5),
  },
  factRow: { flexDirection: 'row', alignItems: 'center', marginTop: theme.sp(4) },
  fact: { color: theme.colors.textSub, fontSize: theme.fontSize.sm },
  factDot: { color: theme.colors.textSub, marginHorizontal: theme.sp(2) },
  actions: { flexDirection: 'row', gap: theme.sp(3), marginTop: theme.sp(6) },
  ghost: {
    flex: 1, height: theme.sp(13), borderRadius: theme.radius.pill,
    borderWidth: 1, borderColor: theme.colors.cardBorder2,
    alignItems: 'center', justifyContent: 'center',
  },
  ghostTxt: { color: theme.colors.textWhite, fontSize: theme.fontSize.card },
  solid: {
    flex: 1, height: theme.sp(13), borderRadius: theme.radius.pill,
    backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center',
  },
  solidTxt: { color: '#1B2240', fontSize: theme.fontSize.card, fontWeight: theme.weight.semibold as any },
});
