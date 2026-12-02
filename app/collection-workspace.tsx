import { notFound } from "next/navigation";
import { getCollectionState } from "./actions";
import CollectionManager from "./collection-manager";

type CollectionWorkspaceProps = {
  initialLocationView: string;
  locationId?: string;
};

export default async function CollectionWorkspace({
  initialLocationView,
  locationId,
}: CollectionWorkspaceProps) {
  const { collection, locations, version } = await getCollectionState();

  if (
    locationId !== undefined &&
    (!/^\d+$/.test(locationId) ||
      !locations.some((location) => location.id === Number(locationId)))
  ) {
    notFound();
  }

  return (
    <CollectionManager
      key={initialLocationView}
      initialCollection={collection}
      initialCollectionVersion={version}
      initialLocations={locations}
      initialLocationView={initialLocationView}
    />
  );
}
