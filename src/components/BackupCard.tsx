import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert } from 'react-native';

import { Body, Button, Card, Title } from './ui';
import { backupReady, backupStatus, backupToDrive, latestBackup, restoreCallData, restoreDeviceSettings, restoreFromDrive, restoreMeetings, type BackupStatus } from '../lib/backup';
import { chosenDriveAccount, connectedEmails, driveAccountEmail, setDriveAccount } from '../lib/google';
import { formatManila } from '../lib/manilaTime';
import { useStore } from '../lib/store';

/**
 * 구글 드라이브 백업·복구: 기억·할 일·설정·견적 보관함·단가·일지·최근 대화·통화 요약을 '도로시 백업' 폴더에
 * 올리고, 폰을 바꿔도 되살린다. 비밀(API 키·회사 토큰)은 넣지 않는다. 어느 계정 드라이브에 올리는지와
 * 마지막 자동 백업이 실패한 이유를 보여 준다.
 */
export function BackupCard() {
  const { getState, actions } = useStore();
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<string | null>(null);
  const [account, setAccount] = useState('');
  const [problem, setProblem] = useState('');
  const [status, setStatus] = useState<BackupStatus>({});
  const [emails, setEmails] = useState<string[]>([]);

  const refresh = useCallback(async () => {
    const [ok, st, list] = await Promise.all([backupReady().catch(() => false), backupStatus().catch(() => ({})), connectedEmails().catch(() => [])]);
    setReady(ok);
    setStatus(st);
    setEmails(list);
    if (!list.length) return;
    try {
      setAccount(await driveAccountEmail());
      setProblem('');
    } catch (e) {
      setAccount('');
      setProblem(e instanceof Error ? e.message : String(e));
    }
    latestBackup()
      .then((b) => setLast(b?.name ?? null))
      .catch(() => {});
  }, []);

  // 설정 화면에 돌아올 때마다 새로(다른 카드에서 구글을 다시 연결했을 수 있으니).
  useFocusEffect(
    useCallback(() => {
      refresh();
    }, [refresh]),
  );

  if (!ready) {
    return (
      <Card>
        <Title>☁️ 백업 (구글 드라이브)</Title>
        <Body muted>
          {emails.length && problem
            ? problem
            : '구글을 연결하면 기억·할 일·설정을 드라이브에 자동 백업하고, 폰을 바꿔도 되살릴 수 있어요. 위 "구글 연결"을 먼저 해주세요.'}
        </Body>
      </Card>
    );
  }

  const doBackup = async () => {
    setBusy(true);
    try {
      const r = await backupToDrive(getState());
      setLast(r.name);
      Alert.alert('백업 완료', `${r.account} 드라이브의 '도로시 백업' 폴더에 저장했어요.\n${r.name}`);
    } catch (e) {
      Alert.alert('백업 실패', e instanceof Error ? e.message : '다시 시도해 주세요.');
    } finally {
      setBusy(false);
      refresh();
    }
  };

  /** 백업 계정 바꾸기(구글 계정이 둘 이상일 때): 누를 때마다 다음 계정으로. 안드로이드 알림창은 버튼이 3개까지라 목록 대신 차례로. */
  const nextAccount = async () => {
    const cur = account || (await chosenDriveAccount());
    const next = emails[(emails.indexOf(cur) + 1) % emails.length] ?? emails[0];
    await setDriveAccount(next);
    await refresh();
    Alert.alert('백업 계정', `이제 ${next} 드라이브에 백업하고 통화 녹음도 올려요. 이 계정에 드라이브 권한이 없으면 자동으로 다른 계정을 써요.`);
  };

  const doRestore = async () => {
    Alert.alert('복구', '가장 최근 백업을 불러와 되살려요. 지금 것과 합쳐지고(같은 항목은 유지), 알림은 이 폰에 다시 예약해요. 비밀번호/API 키는 복구되지 않아요. 진행할까요?', [
      { text: '취소' },
      {
        text: '복구',
        onPress: async () => {
          setBusy(true);
          try {
            const b = await restoreFromDrive();
            if (!b) { Alert.alert('백업 없음', '드라이브에 복구할 백업이 없어요. 먼저 백업을 만들어 주세요.'); return; }
            const res = await actions.applyBackup(b);
            const calls = await restoreCallData(b).catch(() => 0);
            const meetingCount = await restoreMeetings(b).catch(() => 0);
            await restoreDeviceSettings(b).catch(() => {}); // 업무 패턴 '내 이름'·받아쓰기 단어장
            const parts = [
              `기억 ${res.memories}개`,
              `할 일 ${res.tasks}개`,
              `회신 ${res.followups}개`,
              res.documents ? `견적·문서 ${res.documents}개` : '',
              res.journal ? `일지 ${res.journal}개` : '',
              res.chat ? `대화 ${res.chat}개` : '',
              calls ? `통화 요약 ${calls}개` : '',
              meetingCount ? `회의 기록 ${meetingCount}개` : '',
            ].filter(Boolean);
            Alert.alert('복구 완료', `${parts.join(', ')}를 되살렸어요(이미 있던 건 유지).`);
          } catch (e) {
            Alert.alert('복구 실패', e instanceof Error ? e.message : '다시 시도해 주세요.');
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  };

  return (
    <Card>
      <Title>☁️ 백업 (구글 드라이브)</Title>
      <Body muted>
        기억·할 일·회신·설정·견적 보관함·단가·일지·최근 대화·통화 요약·회의 기록을 드라이브 &apos;도로시 백업&apos;에 하루 한 번 저장해요. 카톡·문자 알림 기록도 같은 폴더에 따로 올려요. (API 키·회사 토큰은 보안상 넣지 않아요.)
      </Body>
      {!!account && <Body muted>백업 계정: {account}</Body>}
      {!!problem && <Body muted>⚠️ {problem}</Body>}
      {last && <Body muted>최근 백업: {last}</Body>}
      {!!status.error && (
        <Body muted>
          ⚠️ 자동 백업 실패 ({formatManila(status.error.at)}): {status.error.message}
        </Body>
      )}
      <Button label={busy ? '처리 중…' : '지금 백업하기'} onPress={doBackup} disabled={busy} />
      <Button label="최근 백업에서 복구" variant="ghost" onPress={doRestore} disabled={busy} />
      {emails.length > 1 && <Button label="백업 계정 바꾸기" variant="ghost" onPress={nextAccount} disabled={busy} />}
    </Card>
  );
}
