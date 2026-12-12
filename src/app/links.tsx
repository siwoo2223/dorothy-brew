// 거래처 연결(/links?name=): 거래처 ↔ 카톡 방·메일·전화를 사장님이 한 번 확정해 둔다.
// 거래처 목록은 회사 서버(미수·최근 화물)와 이미 연결한 것에서, 방 목록은 이 폰의 최근 45일 카톡 알림에서.
// 비슷한 방은 '후보'로만 보여 주고, 누를 때만 연결한다(짐작으로 연결하지 않음).
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { Card } from '../components/ui';
import * as company from '../lib/company';
import { linkFor, suggestRooms, type CustomerLink, type CustomerRef } from '../lib/customerLinks';
import { saveCustomerLink, useCustomerLinks } from '../lib/customerLinkStore';
import { companyReceivables, shipmentsPage } from '../lib/homeSummary';
import * as inbox from '../lib/inbox';
import { roomKey } from '../lib/roomMatch';
import { useTheme } from '../lib/theme';

const DAY = 86_400_000;
const within = <T,>(p: Promise<T>, ms: number, fallback: T) => Promise.race([p.catch(() => fallback), new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);

export default function LinksScreen() {
  const t = useTheme();
  const params = useLocalSearchParams<{ name?: string }>();
  const links = useCustomerLinks();
  const [customers, setCustomers] = useState<CustomerRef[] | null>(null);
  const [rooms, setRooms] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [q, setQ] = useState(String(params.name ?? ''));
  const [open, setOpen] = useState<string | null>(params.name ? String(params.name) : null);

  useEffect(() => {
    let alive = true;
    (async () => {
      await company.loadCompanyConfig().catch(() => {});
      const on = company.companyConfigured();
      const [recv, ships, msgs] = await Promise.all([
        on ? within(companyReceivables(), 8000, null) : Promise.resolve(null),
        on ? within(shipmentsPage({}).then((p) => p.shipments), 8000, []) : Promise.resolve([]),
        within(inbox.getMessages(Date.now() - 45 * DAY, 2000), 5000, [] as inbox.InboxMessage[]),
      ]);
      if (!alive) return;
      const list: CustomerRef[] = [];
      const add = (c: CustomerRef) => {
        if (c.name.trim().length >= 2 && !list.some((x) => roomKey(x.name) === roomKey(c.name))) list.push(c);
      };
      if (recv?.kind === 'ok') for (const c of recv.data.customers) add({ name: c.name, nameEn: c.nameEn, customerId: c.customerId });
      for (const s of ships) if (s.customer) add({ name: s.customer });
      setCustomers(list);
      setRooms([...new Set(msgs.filter((m) => m.app === '카카오톡').map((m) => String(m.conversation || m.sender || '').trim()).filter(Boolean))]);
      setNote(on ? '' : '회사 현황이 연결되지 않아 이미 연결한 거래처만 보여요.');
    })();
    return () => {
      alive = false;
    };
  }, []);

  // 이미 연결했지만 지금 회사 목록에 없는 거래처도 보이게.
  const all = useMemo(() => {
    const list = [...(customers ?? [])];
    for (const l of links) if (!list.some((c) => roomKey(c.name) === roomKey(l.customer))) list.push({ name: l.customer, nameEn: l.nameEn, customerId: l.customerId });
    const k = roomKey(q);
    return list.filter((c) => !k || roomKey(c.name).includes(k) || roomKey(c.nameEn ?? '').includes(k));
  }, [customers, links, q]);
  const linkedCount = all.filter((c) => linkFor(links, c)).length;

  return (
    <ScrollView style={{ backgroundColor: t.bg }} contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <Text style={{ color: t.subtext, fontSize: 13, lineHeight: 19, fontFamily: t.bodyFont }}>
        거래처마다 카톡 방·메일·전화를 한 번 확정해 두면, 미수 독촉·거래처 한 장·답장 초안이 이름을 짐작하지 않고 그 방을 써요. 회색 후보는 이름이 비슷한 방이에요 — 맞으면
        눌러서 연결하세요.
      </Text>
      <TextInput
        value={q}
        onChangeText={setQ}
        placeholder="거래처 찾기"
        placeholderTextColor={t.subtext}
        style={[styles.input, { color: t.text, borderColor: t.border, backgroundColor: t.card, fontFamily: t.bodyFont }]}
      />
      {customers == null ? <ActivityIndicator /> : <Text style={{ color: t.subtext, fontSize: 12, fontFamily: t.bodyFont }}>연결됨 {linkedCount} / {all.length}곳{note ? ` · ${note}` : ''}</Text>}
      {all.map((c) => (
        <CustomerRow key={c.name} c={c} link={linkFor(links, c)} links={links} rooms={rooms} open={open === c.name} onToggle={() => setOpen(open === c.name ? null : c.name)} />
      ))}
    </ScrollView>
  );
}

function CustomerRow({ c, link, links, rooms, open, onToggle }: { c: CustomerRef; link: CustomerLink | null; links: CustomerLink[]; rooms: string[]; open: boolean; onToggle: () => void }) {
  const t = useTheme();
  const [pick, setPick] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const base: Omit<CustomerLink, 'updatedAt'> = {
    customer: link?.customer ?? c.name,
    customerId: link?.customerId ?? c.customerId,
    nameEn: link?.nameEn ?? c.nameEn,
    kakaoRooms: link?.kakaoRooms ?? [],
    emails: link?.emails ?? [],
    phones: link?.phones ?? [],
    note: link?.note,
  };
  const save = (patch: Partial<Omit<CustomerLink, 'updatedAt'>>) => saveCustomerLink({ ...base, ...patch });
  const sugg = link?.kakaoRooms.length ? [] : suggestRooms(c, rooms, links);
  const k = roomKey(pick);
  const found = k ? rooms.filter((r) => roomKey(r).includes(k) && !base.kakaoRooms.includes(r)).slice(0, 6) : [];

  const chip = (label: string, onPress: () => void, kind: 'on' | 'sugg' | 'del') => (
    <Pressable
      key={kind + label}
      onPress={onPress}
      accessibilityRole="button"
      style={[
        styles.chip,
        { borderColor: kind === 'on' ? t.accent : t.border, backgroundColor: kind === 'on' ? t.accentSoft : 'transparent' },
        t.pixel && { borderRadius: 0, borderWidth: 2 },
      ]}
    >
      <Text style={{ color: kind === 'sugg' ? t.subtext : t.text, fontSize: 13, fontFamily: t.bodyFont }}>{label}</Text>
    </Pressable>
  );

  return (
    <Card style={{ gap: 8, padding: 14 }}>
      <Pressable onPress={onToggle} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }} accessibilityRole="button">
        <Text style={{ color: t.text, fontSize: 15, fontWeight: '700', flex: 1, fontFamily: t.font }} numberOfLines={1}>
          {link ? '✅ ' : ''}
          {c.name}
          {c.nameEn ? <Text style={{ color: t.subtext, fontWeight: '400' }}> {c.nameEn}</Text> : null}
        </Text>
        <Text style={{ color: t.subtext }}>{open ? '▴' : '▾'}</Text>
      </Pressable>
      <View style={styles.chips}>
        {base.kakaoRooms.map((r) => chip(`💬 ${r}  ✕`, () => save({ kakaoRooms: base.kakaoRooms.filter((x) => x !== r) }), 'on'))}
        {sugg.map((r) => chip(`+ ${r}`, () => save({ kakaoRooms: [...base.kakaoRooms, r] }), 'sugg'))}
        {!base.kakaoRooms.length && !sugg.length && !open ? <Text style={{ color: t.subtext, fontSize: 12, fontFamily: t.bodyFont }}>비슷한 카톡 방이 없어요 — 눌러서 직접 고르기</Text> : null}
      </View>
      {open ? (
        <View style={{ gap: 8 }}>
          <TextInput value={pick} onChangeText={setPick} placeholder="카톡 방 이름으로 찾기" placeholderTextColor={t.subtext} style={[styles.input, { color: t.text, borderColor: t.border, fontFamily: t.bodyFont }]} />
          {found.length ? <View style={styles.chips}>{found.map((r) => chip(`+ ${r}`, () => (save({ kakaoRooms: [...base.kakaoRooms, r] }), setPick('')), 'sugg'))}</View> : null}
          <View style={styles.chips}>
            {base.emails.map((e) => chip(`✉️ ${e}  ✕`, () => save({ emails: base.emails.filter((x) => x !== e) }), 'on'))}
            {base.phones.map((p) => chip(`📞 ${p}  ✕`, () => save({ phones: base.phones.filter((x) => x !== p) }), 'on'))}
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TextInput
              value={email}
              onChangeText={setEmail}
              placeholder="메일 추가"
              autoCapitalize="none"
              keyboardType="email-address"
              placeholderTextColor={t.subtext}
              onSubmitEditing={() => /.+@.+\..+/.test(email.trim()) && (save({ emails: [...base.emails, email.trim().toLowerCase()] }), setEmail(''))}
              style={[styles.input, { flex: 1, color: t.text, borderColor: t.border, fontFamily: t.bodyFont }]}
            />
            <TextInput
              value={phone}
              onChangeText={setPhone}
              placeholder="전화 추가"
              keyboardType="phone-pad"
              placeholderTextColor={t.subtext}
              onSubmitEditing={() => phone.replace(/\D/g, '').length >= 7 && (save({ phones: [...base.phones, phone.trim()] }), setPhone(''))}
              style={[styles.input, { flex: 1, color: t.text, borderColor: t.border, fontFamily: t.bodyFont }]}
            />
          </View>
          <TextInput
            defaultValue={base.note ?? ''}
            placeholder="메모(담당자 이름 등)"
            placeholderTextColor={t.subtext}
            onEndEditing={(e) => {
              const v = e.nativeEvent.text.trim();
              if (v !== (base.note ?? '')) save({ note: v || undefined });
            }}
            style={[styles.input, { color: t.text, borderColor: t.border, fontFamily: t.bodyFont }]}
          />
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12, paddingBottom: 40 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, fontSize: 14 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 6 },
});
