// Pentru testul de la cap la coadă: botul pornit și „mereu noapte”.
// Se importă DUPĂ ./test-env și ÎNAINTE de codul proiectului.
process.env.BOT_ENABLED = "true";
process.env.SUPPORT_HOURS = "Sun=00:00-00:01"; // practic niciodată program → botul lucrează oricând rulăm testul
process.env.WAIT_FOR_MORE_MS = "0"; // fără așteptare în teste