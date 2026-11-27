import { notFound } from "next/navigation";
import { getLocations, getCollection } from "./actions";
import CollectionManager from "./collection-manager";

type CollectionWorkspaceProps = {
  initialLocationView: string;
  locationId?: string;
};

export default async function CollectionWorkspace({
  initialLocationView,
  locationId,
}: CollectionWorkspaceProps) {
  const [collection, locations] = await Promise.all([
    getCollection(),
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
      initialCollection={collection}
      initialLocations={locations}
      initialLocationView={initialLocationView}
    />
  );
}
