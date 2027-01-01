import "reflect-metadata";
import { migrate } from "./store";
migrate()
  .then(() => console.log("Migrations complete"))
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
