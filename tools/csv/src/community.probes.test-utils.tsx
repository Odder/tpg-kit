// What stands in for the community widgets in the community cases. Each is @tpg-kit/widgets', with
// goldens of its own in ui/widgets (cards-goldens: the card, the visibility panel, the server select,
// the editor picker, the share button; maps-goldens: the map and its preview), and reads the site's
// services or draws a map. Here each writes the props the page hands it into the DOM (functions as
// "[function]"), and a case answers for it as someone using it does: views a card, saves the
// visibility panel, picks a server or a dataset, closes the preview. The two that read nothing
// (VisibilityBadge, DisclaimerBanner) run as themselves. The tests put these in for @tpg-kit/widgets'.
import { onCleanup } from 'solid-js';

const json = (props: object) => JSON.stringify(props, (_k, v) => (typeof v === 'function' ? '[function]' : v));

// biome-ignore lint/suspicious/noExplicitAny: each widget's props, taken as the page hands them over.
type Props = Record<string, any>;

/** The mounted widgets' props, newest last, while a case runs. */
const mounted: Record<string, Props[]> = {};
export function resetWidgets(): void {
  for (const k of Object.keys(mounted)) delete mounted[k];
}
function keep(kind: string, props: Props): void {
  const list = (mounted[kind] ??= []);
  list.push(props);
  onCleanup(() => {
    const i = list.indexOf(props);
    if (i >= 0) list.splice(i, 1);
  });
}
function latest(kind: string): Props {
  const p = mounted[kind]?.at(-1);
  if (!p) throw new Error(`no ${kind} on the page`);
  return p;
}
const probe = (kind: string) =>
  function Probe(props: Props) {
    keep(kind, props);
    return <div data-probe={kind} data-props={json(props)} />;
  };

export const CommunityCsvCard = probe('CommunityCsvCard');
export const CommunityMap = probe('CommunityMap');
export const MapPreviewModal = probe('MapPreviewModal');
export const PublishFromEditorPicker = probe('PublishFromEditorPicker');
export const VisibilityPanel = probe('VisibilityPanel');
export const ServerSelect = probe('ServerSelect');
export const ShareLinkButton = probe('ShareLinkButton');

/** "View" on the card of the CSV whose name is `name`. */
export function viewCard(name: string): void {
  const card = (mounted.CommunityCsvCard ?? []).filter((p) => p.meta?.display_name === name);
  if (card.length !== 1) throw new Error(`${card.length} cards for ${JSON.stringify(name)}`);
  if (!card[0].onView) throw new Error(`the card for ${JSON.stringify(name)} has no View`);
  card[0].onView();
}
/** The preview's close button. */
export const closePreview = (): void => latest('MapPreviewModal').onClose();
/** The visibility panel's "Save changes", with these settings. */
export const saveVisibility = (visibility: 'public' | 'list' | 'private', allowedUsers: string[]): void =>
  latest('VisibilityPanel').onSave(visibility, allowedUsers);
/** A server picked in the server select (null: "No server"). */
export const chooseServer = (server: { id: string; label: string; name?: string; aliases: string[] } | null): void => latest('ServerSelect').onChange(server);
/** A dataset picked in the editor picker, as the picker hands it over. */
export const pickDataset = (pick: { canonicalCsv: string; rowCount: number; label: string; datasetId: string }): void =>
  latest('PublishFromEditorPicker').onPick(pick);
