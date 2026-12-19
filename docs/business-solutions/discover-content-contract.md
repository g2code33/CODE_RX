# Discover imagery and PHANTOM content support

## Current PHANTOM capability used

Discover uses the existing public `GET /api/site-content` contract and `SiteContent.media` map. It adds no API endpoint, table, permission, or upload mechanism. PHANTOM's existing Website Builder handles image replacement using its current media upload and `content.manage` publish flow.

The `VisualEditor` toolbar now has **Discover images**. Open that view, leave the builder in Edit mode, select any of the nine photographs, then upload a replacement or enter a media URL and save it in the inspector. The nine stable media keys are:

- `businessDiscover.businesses.01` through `.03`
- `businessDiscover.solutions.01` through `.03`
- `businessDiscover.services.01` through `.03`

The live Business Discover page reads those published values from the existing site-content object. Blank or absent media values fall back to the local illustrative images, so an empty media map does not create broken pictures. The same media keys are shown in `src/components/Business/discoverDestinations.ts` and used by both the public scene and the Website Builder preview.

## What remains local

The three destination records and their ordering, titles, descriptions, route links, publication flags, and fixed three-image slots remain in `src/components/Business/discoverDestinations.ts`. PHANTOM can replace each picture now, but the current site-content API does not provide a Discover destination collection, ordering, or destination-level publish/unpublish controls. Those were not invented as new APIs.

If PHANTOM later adds a first-class destination workflow, its public contract can replace the local destination seed while preserving the shared scene renderer and image-slot fallback behavior.

## Asset provenance

The nine default JPGs are original generated concept artwork for this page. The small note in Discover identifies them as illustrative; they do not depict CodeRx customers or claim a real deployment. PHANTOM-published images override them at runtime, without a site rebuild.
