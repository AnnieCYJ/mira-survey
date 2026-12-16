/**
 * CoachChatScreen —— IronM 教练机制在 Mira 内的对话页（2026-12-10）
 *
 * 只做行为层：今天怎么动、动作怎么换、做完怎么记。
 * 不做心理评分、诊断、替用户决定。数字由服务端重算并附出处；草稿要确认才生效。
 * 急症/红旗端侧离线拦截——命中时请求根本不发。
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TextInput, TouchableOpacity,
  ActivityIndicator, StatusBar,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { LinearGradient } from 'expo-linear-gradient';
import BackButton from '../components/BackButton';
import GlassCTA, { glassText } from '../components/GlassCTA';
import LunaMiraFace from '../components/LunaMiraFace';
import { theme } from '../theme/theme';
import { useRingState } from '../hooks/useRingState';
import { askCoach, type CoachFact, type CoachDraft } from '../ai/coachAsk';
import { buildCoachSummary } from '../lib/coachSummary';

const { colors, sp, fontSize } = theme;

type Msg = {
  id: string;
  from: 'user' | 'coach';
  text: string;
  facts?: CoachFact[];
  draft?: CoachDraft | null;
  local?: boolean;
  note?: string;
};

type Props = {
  route?: { params?: { plan?: string; question?: string } };
};

let seq = 0;
const nextId = () => `m${Date.now()}-${seq++}`;

const STARTERS = [
  '昨晚没睡好，今天怎么动？',
  '膝盖不舒服，能换个动作吗？',
  '刚才那些数字是怎么算的？',
];

function FactRow({ fact }: { fact: CoachFact }) {
  const [open, setOpen] = useState(false);
  return (
    <View style={s.fact}>
      <TouchableOpacity onPress={() => setOpen((v) => !v)} activeOpacity={0.7}>
        <Text style={s.factText}>{fact.text}</Text>
        <Text style={s.factToggle}>{open ? '收起出处' : '看出处'}</Text>
      </TouchableOpacity>
      {open ? (
        <View style={s.factSource}>
          <Text style={s.factSourceLine}>来源：{fact.source}</Text>
          <Text style={s.factSourceLine}>{fact.how}</Text>
        </View>
      ) : null}
    </View>
  );
}

function DraftCard({ draft }: { draft: CoachDraft }) {
  const [status, setStatus] = useState<'pending' | 'confirmed' | 'undone'>(draft.status || 'pending');
  return (
    <View style={s.draft}>
      <View style={s.draftHead}>
        <Text style={s.draftTag}>
          {status === 'pending' ? '草稿 · 还没生效' : status === 'confirmed' ? '今天的安排' : '已撤销'}
        </Text>
      </View>
      <Text style={s.draftTitle}>{draft.title}</Text>
      <Text style={s.draftLine}>原计划：{draft.from}</Text>
      <Text style={s.draftLine}>调整为：{draft.to}</Text>
      <Text style={s.draftReason}>{draft.reason}</Text>
      {status === 'pending' ? (
        <View style={s.draftBtns}>
          <GlassCTA solid onPress={() => setStatus('confirmed')} style={s.draftBtn} contentStyle={s.draftBtnSolid}>
            <Text style={glassText.primary}>确认</Text>
          </GlassCTA>
          <GlassCTA solid variant="secondary" onPress={() => setStatus('undone')} style={s.draftBtn} contentStyle={s.draftBtnSolid}>
            <Text style={glassText.secondary}>撤销</Text>
          </GlassCTA>
        </View>
      ) : (
        <View style={s.draftDoneBlock}>
          <Text style={s.draftDone}>
            {status === 'confirmed' ? '✓ 已确认 · 只是今天的安排，随时可以改' : '↩ 已撤销 · 原计划不变'}
          </Text>
          {status === 'confirmed' ? (
            <View style={s.draftRedoBtns}>
              <GlassCTA
                solid
                variant="secondary"
                onPress={() => setStatus('pending')}
                style={s.draftUndoBtn}
                contentStyle={s.draftBtnSolid}
              >
                <Text style={glassText.secondary}>撤销，重新选</Text>
              </GlassCTA>
            </View>
          ) : null}
        </View>
      )}
    </View>
  );
}

export default function CoachChatScreen({ route }: Props) {
  const navigation = useNavigation<any>();
  const insets = useSafeAreaInsets();
  const rs = useRingState();
  const plan = route?.params?.plan;
  // 进入页面时快照一次摘要：聊天过程中戒指数据的实时推进不应改变这次对话的依据
  const summaryRef = useRef(buildCoachSummary(rs || null, plan));
  const [input, setInput] = useState(route?.params?.question || '');
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [busy, setBusy] = useState(false);
  const scrollRef = useRef<ScrollView>(null);

  const scrollDown = () => setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);

  const submit = async (raw?: string) => {
    const q = (raw ?? input).trim();
    if (!q || busy) return;
    setInput('');
    setBusy(true);
    setMsgs((prev) => [...prev, { id: nextId(), from: 'user', text: q }]);
    scrollDown();
    const r = await askCoach(q, summaryRef.current, { scene: 'today' });
    setMsgs((prev) => [...prev, {
      id: nextId(), from: 'coach', text: r.answer,
      facts: r.facts, draft: r.draft, local: r.local, note: r.note,
    }]);
    setBusy(false);
    scrollDown();
  };

  // 从聚合页「问 Mira」带问题进来时，自动发出第一条，直接呈现一问一答（只发一次）
  const didAutoSubmit = useRef(false);
  useEffect(() => {
    const q = route?.params?.question?.trim();
    if (q && !didAutoSubmit.current) {
      didAutoSubmit.current = true;
      submit(q);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <View style={s.page}>
      <LinearGradient
        colors={[colors.bgTop, colors.bgMid, colors.bgBottom]}
        locations={[0, 0.46, 1]}
        style={StyleSheet.absoluteFillObject}
      />
      <StatusBar barStyle="light-content" />

      <View style={[s.header, { paddingTop: insets.top + sp(2) }]}>
        <BackButton onPress={() => navigation.goBack()} color="#FFFFFF" />
        <LunaMiraFace size={30} glow={false} />
        <View style={s.headerText}>
          <Text style={s.sub}>Luna Mira · 只聊今天怎么动</Text>
        </View>
      </View>

      <ScrollView
        ref={scrollRef}
        style={s.scroll}
        contentContainerStyle={s.scrollInner}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {msgs.length === 0 ? (
          <View style={s.welcome}>
            <Text style={s.welcomeTitle}>想问什么，就直说</Text>
            <Text style={s.welcomeText}>数字会附上出处，建议只给选项；要改今天的安排会先出草稿，由你确认。</Text>
            <View style={s.starterWrap}>
              {STARTERS.map((q) => (
                <TouchableOpacity key={q} style={s.starter} onPress={() => submit(q)} activeOpacity={0.75}>
                  <Text style={s.starterText}>{q}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        ) : null}

        {msgs.map((m) => m.from === 'user' ? (
          <View key={m.id} style={s.userRow}>
            <View style={s.userBubble}><Text style={s.userText}>{m.text}</Text></View>
          </View>
        ) : (
          <View key={m.id} style={s.coachRow}>
            <View style={s.coachBubble}>
              <View style={s.coachHead}>
                <View style={s.coachId}>
                  <LunaMiraFace size={24} glow={false} />
                  <Text style={s.coachName}>Luna Mira</Text>
                </View>
                <Text style={s.coachTag}>{m.local ? '离线判定 · 未发送' : '数字已核对'}</Text>
              </View>
              <Text style={s.coachText}>{m.text}</Text>
              {m.facts && m.facts.length > 0 ? (
                <View style={s.facts}>
                  {m.facts.map((f, i) => <FactRow key={`${m.id}-f${i}`} fact={f} />)}
                </View>
              ) : null}
              {m.draft ? <DraftCard draft={m.draft} /> : null}
              {m.note ? <Text style={s.note}>{m.note}</Text> : null}
            </View>
          </View>
        ))}

        {busy ? (
          <View style={s.coachRow}>
            <View style={[s.coachBubble, s.loading]}>
              <ActivityIndicator size="small" color={colors.stateCalm} />
              <Text style={s.loadingText}>教练正在看…</Text>
            </View>
          </View>
        ) : null}
      </ScrollView>

      <View style={[s.composer, { paddingBottom: insets.bottom + sp(2) }]}>
        <View style={s.inputRow}>
          <TextInput
            style={s.input}
            value={input}
            onChangeText={setInput}
            placeholder="问一句今天怎么动…"
            placeholderTextColor="rgba(255,255,255,0.45)"
            returnKeyType="send"
            onSubmitEditing={() => submit()}
            editable={!busy}
            maxLength={500}
          />
          <GlassCTA
            onPress={() => submit()}
            disabled={busy || !input.trim()}
            style={s.send}
            contentStyle={s.sendInner}
            accessibilityLabel="发送问题"
          >
            <Text style={glassText.primary}>发送</Text>
          </GlassCTA>
        </View>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgBottom },
  header: {
    flexDirection: 'row', alignItems: 'center', gap: sp(3),
    paddingHorizontal: sp(5), paddingBottom: sp(3),
  },
  headerText: { flex: 1 },
  sub: { color: 'rgba(255,255,255,0.66)', fontSize: fontSize.tiny, marginTop: 3 },
  scroll: { flex: 1 },
  scrollInner: { paddingHorizontal: sp(5), paddingBottom: sp(6) },
  /* ★ 2026-12-11：「这次对话只依据」卡按用户要求整体移除（basis* 样式一并删除） */
  welcome: { marginTop: sp(8), alignItems: 'center' },
  welcomeTitle: { color: '#FFFFFF', fontSize: fontSize.lg, fontWeight: '700' },
  welcomeText: {
    color: 'rgba(255,255,255,0.68)', fontSize: fontSize.sm, lineHeight: fontSize.body,
    textAlign: 'center', marginTop: sp(2), paddingHorizontal: sp(4),
  },
  starterWrap: { marginTop: sp(5), gap: sp(2), width: '100%' },
  starter: {
    borderRadius: 999, paddingHorizontal: sp(4), paddingVertical: sp(2.5), alignSelf: 'center',
    backgroundColor: 'rgba(255,255,255,0.11)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.22)',
  },
  starterText: { color: '#FFFFFF', fontSize: fontSize.sm },
  userRow: { alignItems: 'flex-end', marginTop: sp(4) },
  userBubble: {
    maxWidth: '84%', borderRadius: 18, borderBottomRightRadius: 6,
    paddingHorizontal: sp(4), paddingVertical: sp(2.5),
    backgroundColor: 'rgba(120,176,255,0.30)', borderWidth: 1, borderColor: 'rgba(160,200,255,0.35)',
  },
  userText: { color: '#FFFFFF', fontSize: fontSize.body, lineHeight: fontSize.lg },
  coachRow: { alignItems: 'flex-start', marginTop: sp(4) },
  coachBubble: {
    width: '100%', borderRadius: 18, borderBottomLeftRadius: 6,
    paddingHorizontal: sp(4), paddingVertical: sp(3.5),
    backgroundColor: 'rgba(255,255,255,0.12)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.20)',
  },
  coachHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  coachId: { flexDirection: 'row', alignItems: 'center', gap: sp(1.5) },
  coachName: { color: colors.stateCalm, fontSize: fontSize.tiny, fontWeight: '800' },
  coachTag: { color: 'rgba(255,255,255,0.55)', fontSize: fontSize.tiny },
  coachText: { color: '#FFFFFF', fontSize: fontSize.body, lineHeight: fontSize.lg, marginTop: sp(2) },
  facts: { marginTop: sp(3), gap: sp(2) },
  fact: {
    borderRadius: 12, paddingHorizontal: sp(3), paddingVertical: sp(2),
    backgroundColor: 'rgba(8,35,68,0.30)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)',
  },
  factText: { color: 'rgba(255,255,255,0.92)', fontSize: fontSize.sm, lineHeight: fontSize.body },
  factToggle: { color: colors.accentText, fontSize: fontSize.tiny, marginTop: 4 },
  factSource: { marginTop: sp(2), paddingTop: sp(2), borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.12)' },
  factSourceLine: { color: 'rgba(255,255,255,0.66)', fontSize: fontSize.tiny, lineHeight: fontSize.body },
  draft: {
    marginTop: sp(3), borderRadius: 16, padding: sp(3),
    backgroundColor: 'rgba(188,203,98,0.12)', borderWidth: 1, borderColor: 'rgba(188,203,98,0.36)',
  },
  draftHead: { flexDirection: 'row', justifyContent: 'flex-end' },
  draftTag: { color: colors.stateCalm, fontSize: fontSize.tiny, fontWeight: '700' },
  draftTitle: { color: '#FFFFFF', fontSize: fontSize.card, fontWeight: '700', marginTop: 2 },
  draftLine: { color: 'rgba(255,255,255,0.82)', fontSize: fontSize.sm, marginTop: 6 },
  draftReason: { color: 'rgba(255,255,255,0.58)', fontSize: fontSize.tiny, marginTop: 6, lineHeight: fontSize.body },
  draftBtns: { flexDirection: 'row', gap: sp(2), marginTop: sp(3) },
  draftBtn: { flex: 1, borderWidth: 1, borderColor: 'rgba(255,255,255,0.42)' },
  draftDone: { color: colors.stateCalm, fontSize: fontSize.sm },
  draftDoneBlock: { marginTop: sp(3) },
  draftRedoBtns: { flexDirection: 'row', gap: sp(2), marginTop: sp(2) },
  draftUndoBtn: { flex: 1, borderWidth: 1, borderColor: 'rgba(255,255,255,0.42)' },
  // ★ 2026-12-16：把草稿卡内按钮铺满、背景连成整块，消除"空隙/缺口"观感。
  //   GlassCTA 默认靠 paddingVertical(sp3.2) 撑高，多个并排时左右两端留白像空隙；
  //   这里统一 minHeight + 让内层 BlurView 填满外壳（不设 contentStyle 的额外 padding）。
  draftBtnSolid: { minHeight: 46, width: '100%', justifyContent: 'center' },
  note: { color: 'rgba(255,255,255,0.48)', fontSize: fontSize.tiny, marginTop: sp(3), lineHeight: fontSize.body },
  loading: { flexDirection: 'row', alignItems: 'center', gap: sp(2) },
  loadingText: { color: 'rgba(255,255,255,0.72)', fontSize: fontSize.sm },
  composer: {
    paddingHorizontal: sp(5), paddingTop: sp(2.5),
    backgroundColor: colors.bgBottom,
  },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: sp(2) },
  input: {
    flex: 1, minHeight: 44, borderRadius: 999, paddingHorizontal: sp(4),
    color: '#FFFFFF', fontSize: fontSize.body,
    backgroundColor: 'rgba(255,255,255,0.11)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.20)',
  },
  send: { borderWidth: 1, borderColor: 'rgba(255,255,255,0.46)' },
  sendInner: { paddingHorizontal: sp(4), paddingVertical: sp(2.6) },
});
