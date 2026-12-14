import { useState } from 'react';

import { Body, Button, Card, Title } from './ui';
import { fetchCompanyRows } from '../lib/company';
import { departureCheck } from '../lib/departureCheck';
import { findOceanShipments, getOceanShipment, loadShipsGoToken } from '../lib/shipsgo';

/**
 * 항차 화물 화면의 [출항 확인](GitHub #237/#238): 대화의 company_departure_check와 같은 확인을 버튼으로.
 * 조회만 한다(회사 서버 읽기 + ShipsGo GET). 누를 때만 조회하고, 결과 글을 그대로 보여 준다 —
 * 회사 기록 출항일과 그 출처(수동 입력 등), ShipsGo의 실제·예정, 차이(⚠️).
 */
export function DepartureCheckCard({ code }: { code: string }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');

  const run = async () => {
    setBusy(true);
    try {
      const token = await loadShipsGoToken();
      setResult(
        await departureCheck(
          { voyageCode: code },
          { now: Date.now(), fetchRows: fetchCompanyRows, token, find: (f) => findOceanShipments(f, { token }), get: (id) => getOceanShipment(id, { token }) },
        ),
      );
    } catch {
      // departureCheck는 오류를 글로 돌려준다 — 여기 오는 것은 토큰 읽기 실패 정도. 원래 오류 글은 보여 주지 않는다.
      setResult('출항 확인을 하지 못했어요. 잠시 뒤 다시 눌러 주세요.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <Title>🚢 {code} 출항 확인</Title>
      <Body muted>회사 기록의 출항·입항일(수동 입력인지 포함)과 ShipsGo 추적의 실제·예정 날짜를 나란히 보여 줘요. 조회만 해요.</Body>
      <Button label={busy ? '확인 중…' : result ? '다시 확인' : '출항 확인'} variant="ghost" onPress={run} disabled={busy} />
      {result ? <Body>{result}</Body> : null}
    </Card>
  );
}
