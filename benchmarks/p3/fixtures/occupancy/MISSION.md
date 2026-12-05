Repair the workstation occupancy report. For each booking ID, use the revision with the highest number, even when revisions arrive out of order. An identical repeated revision represents one event. The latest revision can cancel the booking or move it to a different workstation. Distinct booking IDs can overlap.

Return occupied integer minutes per workstation within the requested half-open reporting window, in workstation name order. Count each occupied minute once. Exclude workstations with zero occupied minutes. Inputs contain valid integer times and revisions. Equal revisions of a booking have identical contents.

Keep the public API and result format. Change only `bookings.mjs` and `occupancy.mjs`. Run `node --test public.test.mjs` offline.
