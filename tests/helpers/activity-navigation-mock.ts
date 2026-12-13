// Source for the next/navigation modules bundled by the esbuild fixtures.
const searchParams = 'export function useSearchParams() { return new URLSearchParams(); }';

export function activityNavigationMock(pathname: string) {
  return `${searchParams}
    export function usePathname() { return ${JSON.stringify(pathname)}; }
  `;
}

export const recoveryNavigationMock = `${searchParams}
  export function usePathname() {
    return window.location.pathname.endsWith('-seller')
      ? '/seller/finance/recoveries/fixture'
      : '/admin/payments/recoveries/fixture';
  }
`;
