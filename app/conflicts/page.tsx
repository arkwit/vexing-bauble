import { Suspense } from "react";
import CollectionLoading from "../collection-loading";
import CollectionWorkspace from "../collection-workspace";

export default function ConflictsPage() {
  return (
    <Suspense fallback={<CollectionLoading />}>
      <CollectionWorkspace initialLocationView="conflicts" />
    </Suspense>
  );
}
