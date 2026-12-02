import { notFound } from "next/navigation";
import { getLocations, getCollectionSnapshot } from "./actions";
import CollectionManager from "./collection-manager";

type CollectionWorkspaceProps = {
  initialLocationView: string;
  locationId?: string;
};

export default async function CollectionWorkspace({
  initialLocationView,
  locationId,
}: CollectionWorkspaceProps) {
  const [snapshot, locations] = await Promise.all([
    getCollectionSnapshot(),
    getLocations(),
  ]);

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
      initialCollection={snapshot.collection}
      initialCollectionVersion={snapshot.version}
      initialLocations={locations}
      initialLocationView={initialLocationView}
    />
  );
}
