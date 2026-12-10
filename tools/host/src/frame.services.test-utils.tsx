// The test's Frame for the host's frame cases: the site's services, as the shell's frame provides
// them, with what the pages read of them from the case's site (the Setup page's server picker: the
// sign-in's servers and the site's registry, frame.site.test-utils.ts). Imported in each tab's own
// registry (frame.equivalence.test.tsx's load), so its provider is the one the tab's widgets read.
import { type Services, ServicesProvider } from '@tpg-kit/widgets';
import { createMockServices } from '@tpg-kit/widgets/mock';
import type { JSX } from '@solidjs/web';
import * as site from './frame.site.test-utils';
import { caseSite } from './site-cases.test-utils';

export function ServicesFrame(props: { children: JSX.Element }): JSX.Element {
  const { services } = createMockServices();
  const theirs: Services = {
    ...services,
    auth: { ...services.auth, ensureGuilds: site.ensureGuilds, myTpgServers: site.myTpgServers, isInServer: site.isInServer, login: site.login },
    servers: caseSite().servers,
  };
  return <ServicesProvider services={theirs}>{props.children}</ServicesProvider>;
}
