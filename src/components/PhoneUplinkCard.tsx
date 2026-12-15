import { useEffect, useState } from 'react';

import { Body, Button, Card, Title } from './ui';
import { companyFileUrl } from '../lib/company';
import { configurePhoneUplink, notificationAccessGranted, phoneUplinkStatus, phoneUplinkSupported, type PhoneUplinkStatus } from '../lib/inbox';
import { useStore } from '../lib/store';

/**
 * 카톡 알림을 회사 서버로 (2026-12-15). 사무실 PC 는 카톡 목록을 글자 인식으로 읽어 방 이름이 깨질 때가 있어서,
 * 이름이 정확한 폰 알림을 함께 올린다. 기본은 꺼짐 — 이 폰 주인이 직접 켠다.
 */
export function PhoneUplinkCard() {
  const { state } = useStore();
  const [status, setStatus] = useState<PhoneUplinkStatus | null>(null);
  const [granted, setGranted] = useState(true);

  useEffect(() => {
    if (!phoneUplinkSupported()) return;
    const tick = () => {
      setStatus(phoneUplinkStatus());
      setGranted(notificationAccessGranted());
    };
    const first = setTimeout(tick, 0);
    const id = setInterval(tick, 5000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, []);

  if (!phoneUplinkSupported()) return null;

  const connected = !!state.companyUrl && !!state.companyToken;
  const on = !!status?.on;
  const toggle = () => {
    configurePhoneUplink(!on, companyFileUrl('dorothy_kakao_phone.php'), state.companyToken);
    setStatus(phoneUplinkStatus());
  };

  return (
    <Card>
      <Title>📤 카톡 알림 회사 서버로</Title>
      <Body muted>
        켜면 이 폰에 온 카톡 알림(방 이름 · 보낸 사람 · 글)을 회사 서버에 올려요. 앱이 꺼져 있어도 돼요. 개인 방도 함께 올라가요. 글은 72시간 뒤 서버에서 지워져요.
      </Body>
      {!granted && <Body muted>먼저 위 &quot;메시지 알림 접근&quot;을 켜 주세요.</Body>}
      {!connected && <Body muted>먼저 아래 &quot;회사 현황 연결&quot;에 주소와 토큰을 넣어 주세요.</Body>}
      {on && (
        <Body>
          {status?.lastOkAt ? `✅ 마지막으로 올린 때: ${new Date(status.lastOkAt).toLocaleString('ko-KR')}` : '켜졌어요. 다음 카톡 알림부터 올려요.'}
          {status?.pending ? ` · 기다리는 것 ${status.pending}개` : ''}
        </Body>
      )}
      {on && !!status?.error && <Body>⚠️ {status.error} 저절로 다시 시도해요.</Body>}
      <Button label={on ? '끄기' : '켜기'} variant={on ? 'ghost' : undefined} onPress={toggle} disabled={!on && (!connected || !granted)} />
      <Body muted>PC 카톡을 쓰는 동안 폰 알림이 안 오면 카톡 알림 설정에서 PC 사용 중에도 알림을 받게 해 주세요.</Body>
    </Card>
  );
}
