/** 에뮬레이터 재현 실험용 스위치(EXPO_PUBLIC_REPRO_VARIANT=쉼표로 나눈 이름들). 보통 빌드에선 늘 false. */
const V = (process.env.EXPO_PUBLIC_REPRO_VARIANT ?? '').split(',');
export const repro = (name: string): boolean => V.includes(name);
