# Import file formats

You can load your own records from **Sources and your own files** in the sidebar. Files are checked in the browser, stay in the current tab, and are never uploaded. Rows that fail a check are listed with the reason.

- CSV: UTF-8, one header row, empty cells for unknown values.
- GeoJSON: one `FeatureCollection` in WGS84 longitude and latitude.
- Dates: `YYYY-MM-DD`. Money and areas: plain numbers, in US dollars and square feet.

## Projects: `projects.csv`

| Column | Required | Meaning |
| --- | --- | --- |
| `project_id` | Yes | Stable unique identifier; do not recycle across updates. |
| `name` | Yes | Public project name or concise descriptive name. |
| `municipality` | Yes | Municipality, such as Newark or Harrison. |
| `address` | Yes | Street address or documented site description. |
| `longitude`, `latitude` | Yes for CSV | Verified project location in WGS84; use a site polygon GeoJSON separately if point accuracy is inadequate. |
| `status` | Yes | One of `proposed`, `approved`, `under_construction`, `completed`, `on_hold`, `cancelled`, `unknown`. |
| `status_as_of` | Yes | Date the status was verified, not the page publication date unless they coincide. |
| `source_url` | Yes | Link to the record supporting identity, location, and status. |
| `project_type` | Optional | Housing, mixed use, commercial, civic, industrial, etc.; supply a definition for local categories. |
| `units`, `gross_sqft`, `stories` | Optional | Numeric proposed or built values; state which in source notes. |
| `approval_date`, `start_date`, `completion_date` | Optional | Only verified dates; blank otherwise. |
| `developer`, `description`, `permit_no` | Optional | Attribution, short description, and a permit link if verified. |

## Vacant sites: CSV or GeoJSON

| Property/column | Required | Meaning |
| --- | --- | --- |
| `site_id` | Yes | Stable unique site identifier. |
| `municipality`, `address` | Yes | Municipality and address or block/lot description. |
| `status` | Yes | One of `vacant_land`, `vacant_building`, `for_sale`, `other`, `unknown`; `for_sale` alone does not imply vacant. |
| `status_as_of` | Yes | Date vacancy/listing status was verified. |
| `source_url` | Yes | Evidence for this status and site location. |
| Geometry or `longitude`, `latitude` | Yes | Verified polygon in GeoJSON or location point in CSV. |
| `parcel_id`, `block`, `lot`, `area_sqft`, `asking_price_usd`, `notes` | Optional | Parcel reference and measured/listed facts, with unknowns blank. |

## PILOT parcels: `pilot_parcels.geojson`

| Feature property | Required | Meaning |
| --- | --- | --- |
| `record_id` | Yes | Unique feature ID, for example agreement plus parcel; never reuse. |
| `agreement_id` | Yes | Stable identifier for the agreement or ordinance. |
| `parcel_id` | Yes | Official parcel identifier; include `block` and `lot` if that is how the source identifies it. |
| `municipality` | Yes | Municipality issuing or covering the agreement. |
| `program_type` | Yes | `PILOT`, `tax_abatement`, or source-defined other program; provide program definition. |
| `status` | Yes | `active`, `expired`, `approved_not_active`, `terminated`, or `unknown`. |
| `status_as_of` | Yes | Date status was verified. |
| `source_url` | Yes | Official agreement, ordinance, or parcel source supporting the claim. |
| `effective_date`, `expiration_date` | Optional | Actual dates when available; blank rather than estimated. |
| `ordinance_id`, `project_id`, `address`, `annual_payment_usd`, `notes` | Optional | Cross-reference and agreement details with units and date basis documented. |

Agreements without parcel outlines go in a CSV with the headers `agreement_id,municipality,program_type,status,status_as_of,source_url`. Optional headers are `ordinance_id,project_id,address,effective_date,expiration_date,notes`.

## Municipal boundaries: `municipalities.geojson`

| Feature property | Required | Meaning |
| --- | --- | --- |
| `geoid` | Yes | Stable source identifier, stored as text. Existing seven-digit local IDs remain supported; documented ten-digit county-subdivision IDs are also accepted. |
| `name`, `state` | Yes | Official name and two-letter state code. |
| `boundary_as_of` | Yes | Source vintage or effective date. |
| `source_url` | Yes | Official GIS download or service page. |
