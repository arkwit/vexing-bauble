import { Suspense } from "react";
import CollectionLoading from "../collection-loading";
import CollectionWorkspace from "../collection-workspace";

export default function PrintPage() {
  return (
    <Suspense fallback={<CollectionLoading />}>
      <CollectionWorkspace initialLocationView="print" />
    </Suspense>
  );
}
