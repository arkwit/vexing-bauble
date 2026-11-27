import { Suspense } from "react";
import CollectionLoading from "../../collection-loading";
import CollectionWorkspace from "../../collection-workspace";

export default function LocationPage({
  params,
}: {
  params: Promise<{ locationId: string }>;
}) {
  return (
    <Suspense fallback={<CollectionLoading />}>
      <LocationWorkspace params={params} />
    </Suspense>
  );
}

async function LocationWorkspace({
  params,
}: {
  params: Promise<{ locationId: string }>;
}) {
  const { locationId } = await params;

  return (
    <CollectionWorkspace
      initialLocationView={`location:${locationId}`}
      locationId={locationId}
    />
  );
}
