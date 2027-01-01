# Flowlink Systems onboarding sample

Use this dataset in a local development or training installation. The company, plant and department names come from the setup discussion. Foundry 2's branches, the named areas, staff identities and vendors are examples. All employee and vendor email addresses use the reserved example.test domain.

## Enter the dataset

1. Bootstrap and activate the local installation using the [operator runbook](../../README.md#start-the-built-stack). Sign in as the authorized setup administrator. Use the Company setup steps below in order.
2. Match existing plants and units by their full path, roles by name, users by email, areas by plant and name, and vendors by code. Compare matching records and keep their existing identities. Resolve conflicting records before continuing. A clean setup will have 13 sample users. The original preview also has one older user, the Department 1 placeholder and its sample area.
3. Review the saved records in **Review and handoff**. Use the local one-time setup link to activate the fictional accounts needed for a coverage scenario. Enroll an authenticator if this installation requires MFA. Keep passwords, setup links, authenticator secrets and license files outside this document. Preparing or accepting a company handoff requires the intended named administrator to participate.

## Company and hierarchy

| Field | Value |
| --- | --- |
| Company display name | Flowlink Systems |
| Parent company | Voith |
| Main contact | Raja Gopal |
| Business address | Arasur, Coimbatore |
| Legal name | Leave blank until confirmed |

Use four levels in this order. **Headquarters → Plant → Department → Sub-department**. Mark Plant as the area boundary. Use India time for both plants. The existing preview stores it as `Asia/Calcutta`.

## Organization structure

Add the two plants under the company root. Add each department directly to its plant. Add the five listed Foundry 1 sub-departments under Fiddling and the two Foundry 2 sub-departments under Maintenance. The two Gas Cutting entries have distinct full paths.

| Plant | Department | Sub-departments |
| --- | --- | --- |
| Foundry 1 | Pattern Shop | |
| Foundry 1 | Store | |
| Foundry 1 | Molding | |
| Foundry 1 | Fiddling | Grinding, Oil Washing, Sand Blasting, Gas Cutting, Welding |
| Foundry 1 | Gas Cutting | |
| Foundry 1 | Safety | |
| Foundry 1 | Pouring | |
| Foundry 1 | Quality | |
| Foundry 1 | Maintenance | |
| Foundry 2 | Melting | |
| Foundry 2 | Pouring | |
| Foundry 2 | Maintenance | Mechanical, Electrical |

## Roles and permissions

Preserve the six role definitions below. Edit draft applies to drafts. Return for changes and Reject permit are separate decisions. A user's default role and home unit fill in starting selections. A dated area assignment gives permit scope.

| Role | Enabled permissions |
| --- | --- |
| Requester | View permits, Create permit, Edit draft, Submit permit, Discard draft |
| Supervisor | View permits, Create permit, Edit draft, Submit permit, Discard draft |
| Approver | View permits, Return for changes, Approve permit, Reject permit, Close permit |
| Area owner | View permits, Create permit, Edit draft, Submit permit, Discard draft, Return for changes, Approve permit, Reject permit, Close permit |
| Safety | View permits, Return for changes, Approve permit, Reject permit, Close permit |
| Security | View permits, Approve permit, Reject permit, Close permit |

## Users

Add the rows below. The email is the listed login plus `@flowlink.example.test`. Use the plant as Location and leave Phone blank.

| Login | Full name | Home unit under Flowlink Systems | Default role | Job title |
| --- | --- | --- | --- | --- |
| meera.nair | Meera Nair | Foundry 1 / Pattern Shop | Area owner | Pattern Shop Lead |
| arun.kumar | Arun Kumar | Foundry 1 / Store | Requester | Stores Coordinator |
| kavya.raman | Kavya Raman | Foundry 1 / Molding | Area owner | Production Lead |
| prakash.iyer | Prakash Iyer | Foundry 1 / Pouring | Supervisor | Shift Supervisor |
| divya.menon | Divya Menon | Foundry 1 / Fiddling | Area owner | Finishing Lead |
| karthik.sundar | Karthik Sundar | Foundry 1 / Fiddling / Welding | Approver | Fabrication Engineer |
| nisha.krishnan | Nisha Krishnan | Foundry 1 / Fiddling / Grinding | Requester | Finishing Technician |
| farah.ali | Farah Ali | Foundry 1 / Safety | Safety | Safety Officer |
| senthil.raj | Senthil Raj | Foundry 1 / Maintenance | Area owner | Maintenance Lead |
| joseph.raj | Joseph Raj | Foundry 1 / Safety | Security | Gate Supervisor |
| priya.das | Priya Das | Foundry 2 / Melting | Area owner | Melt Shop Lead |
| naveen.rao | Naveen Rao | Foundry 2 / Pouring | Supervisor | Shift Supervisor |
| asha.thomas | Asha Thomas | Foundry 2 / Maintenance / Electrical | Area owner | Electrical Maintenance Lead |

## Areas

Choose the plant first. Move only the listed units from that plant's Default Area. Checking a department in the UI also checks its available descendants. Use the full path to distinguish the two Gas Cutting entries. Leave Safety under Foundry 1's Default Area.

| Plant | Named area | Units relative to plant | Owner login | Second approver login |
| --- | --- | --- | --- | --- |
| Foundry 1 | Pattern and Stores | Pattern Shop, Store | meera.nair | |
| Foundry 1 | Molding and Pouring | Molding, Pouring, Quality | kavya.raman | |
| Foundry 1 | Finishing and Fabrication | Fiddling, Fiddling / Grinding, Fiddling / Oil Washing, Fiddling / Sand Blasting, Fiddling / Gas Cutting, Fiddling / Welding, Gas Cutting | divya.menon | karthik.sundar |
| Foundry 1 | Plant Maintenance | Maintenance | senthil.raj | |
| Foundry 2 | Melt and Pour | Melting, Pouring | priya.das | |
| Foundry 2 | Maintenance and Utilities | Maintenance, Maintenance / Mechanical, Maintenance / Electrical | asha.thomas | |

## Employee area assignments

Use the date shown in the plant's roster. **Current** starts today with No expiry. **Expired** starts 30 days ago and ends yesterday. **Scheduled** starts in seven days with No expiry. For a partially populated installation, match the employee, area, role and date window. Preserve historical assignments and check for overlaps. To reproduce the covered preview, activate the six named area owners and Karthik, the second approver in Finishing and Fabrication, through the standard account setup flow. Arun is an optional requester account for permit testing. Confirm each named area has a covered owner and Finishing and Fabrication has two distinct covered approvers. Maintenance and Utilities retains one expired assignment in its history alongside the current one. Other users can start awaiting activation.

| Plant | Area | Login | Assignment role | Dates |
| --- | --- | --- | --- | --- |
| Foundry 1 | Pattern and Stores | meera.nair | Area owner | Current |
| Foundry 1 | Pattern and Stores | arun.kumar | Requester | Current |
| Foundry 1 | Molding and Pouring | kavya.raman | Area owner | Current |
| Foundry 1 | Molding and Pouring | prakash.iyer | Supervisor | Current |
| Foundry 1 | Molding and Pouring | farah.ali | Safety | Current |
| Foundry 1 | Finishing and Fabrication | divya.menon | Area owner | Current |
| Foundry 1 | Finishing and Fabrication | karthik.sundar | Approver | Current |
| Foundry 1 | Finishing and Fabrication | nisha.krishnan | Requester | Current |
| Foundry 1 | Finishing and Fabrication | farah.ali | Safety | Current |
| Foundry 1 | Finishing and Fabrication | joseph.raj | Security | Current |
| Foundry 1 | Plant Maintenance | senthil.raj | Area owner | Current |
| Foundry 1 | Plant Maintenance | nisha.krishnan | Requester | Scheduled |
| Foundry 1 | Default Area | joseph.raj | Security | Current |
| Foundry 2 | Melt and Pour | priya.das | Area owner | Current |
| Foundry 2 | Melt and Pour | naveen.rao | Supervisor | Current |
| Foundry 2 | Maintenance and Utilities | asha.thomas | Area owner | Expired |
| Foundry 2 | Maintenance and Utilities | asha.thomas | Area owner | Current |

## Contractors

Use reference type **Vendor code** and the codes below. The service category explains the example. Use the company name and vendor code in the directory and leave contact fields blank. Permit lookups should offer the nine active entries.

| Vendor code | Contractor name | Example service | Status |
| --- | --- | --- | --- |
| VND-FLS-001 | Kestrel Crane Services | Crane hire and lifting crew | Active |
| VND-FLS-002 | Forgeway Material Handling | Forklift and internal transport | Active |
| VND-FLS-003 | Clearbay Industrial Cleaning | Industrial vacuum and cleaning trucks | Active |
| VND-FLS-004 | Bluekiln Refractories | Furnace and ladle lining repair | Active |
| VND-FLS-005 | Copperleaf Electrical Services | Switchgear and motor servicing | Active |
| VND-FLS-006 | Millwright Rotating Equipment | Pump and compressor overhaul | Active |
| VND-FLS-007 | Northgantry Haulage | Heavy equipment and flatbed transport | Active |
| VND-FLS-008 | Sandcrest Surface Services | Abrasive blasting and surface preparation | Active |
| VND-FLS-009 | Greenbay Foundry Waste Services | Spent sand and slag collection | Active |
| VND-FLS-010 | Rivetline Fabrication Services | Welding and fabrication support | Inactive |
