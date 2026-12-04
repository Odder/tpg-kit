// The World Cup page's pieces the Tournament's page uses too (D59: two tools in one package, so
// they share these instead of importing each other): the shared bits (worldcup/shared.tsx), the
// first-run import gate (worldcup/ImportGate.tsx) and the broadcast look (worldcup/worldcup.css,
// loaded with this module). Inside the package only: the tool's entry is its manifest (D22).
import './worldcup/worldcup.css';

export * from './worldcup/shared';
export { ImportGate } from './worldcup/ImportGate';
