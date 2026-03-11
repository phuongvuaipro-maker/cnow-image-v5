import express from "express";
import { createServer as createViteServer } from "vite";
import Database from "better-sqlite3";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const db = new Database("history.db");

// Initialize database
db.exec(`
  CREATE TABLE IF NOT EXISTS history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    prompt TEXT,
    image TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json({ limit: '50mb' }));

  // API Routes
  app.get("/api/history", (req, res) => {
    try {
      const history = db.prepare("SELECT * FROM history ORDER BY created_at DESC LIMIT 50").all();
      res.json(history);
    } catch (err) {
      res.status(500).json({ error: "Failed to fetch history" });
    }
  });

  app.post("/api/history", (req, res) => {
    const { prompt, image } = req.body;
    if (!prompt || !image) {
      return res.status(400).json({ error: "Prompt and image are required" });
    }
    try {
      const info = db.prepare("INSERT INTO history (prompt, image) VALUES (?, ?)").run(prompt, image);
      res.json({ id: info.lastInsertRowid });
    } catch (err) {
      res.status(500).json({ error: "Failed to save history" });
    }
  });

  app.post("/api/export", async (req, res) => {
    const { baseImage, logoImage, settings, exportSettings } = req.body;
    if (!baseImage) return res.status(400).json({ error: "Base image is required" });

    try {
      const sharp = (await import("sharp")).default;
      
      const baseBuffer = Buffer.from(baseImage.split(",")[1], "base64");
      let pipeline = sharp(baseBuffer);

      // Resize base image
      pipeline = pipeline.resize(exportSettings.width, exportSettings.height, {
        fit: exportSettings.cropMode === "cover" ? "cover" : "inside",
      });

      const composites = [];

      if (logoImage && settings.position) {
        const logoBuffer = Buffer.from(logoImage.split(",")[1], "base64");
        let logoSharp = sharp(logoBuffer);
        
        // Resize logo
        const logoMetadata = await logoSharp.metadata();
        const logoWidth = settings.width;
        const logoHeight = Math.round((logoMetadata.height! / logoMetadata.width!) * logoWidth);
        logoSharp = logoSharp.resize(logoWidth, logoHeight);

        // Apply opacity
        if (settings.opacity < 1) {
          logoSharp = logoSharp.ensureAlpha(settings.opacity);
        }

        const logoFinalBuffer = await logoSharp.toBuffer();

        // Calculate position
        let left = 0;
        let top = 0;
        const padding = settings.padding;

        if (settings.position === "top-left") {
          left = padding;
          top = padding;
        } else if (settings.position === "top-right") {
          left = exportSettings.width - logoWidth - padding;
          top = padding;
        } else if (settings.position === "bottom-left") {
          left = padding;
          top = exportSettings.height - logoHeight - padding;
        } else if (settings.position === "bottom-right") {
          left = exportSettings.width - logoWidth - padding;
          top = exportSettings.height - logoHeight - padding;
        } else if (settings.position === "center") {
          left = Math.round((exportSettings.width - logoWidth) / 2);
          top = Math.round((exportSettings.height - logoHeight) / 2);
        } else if (settings.position === "top-center") {
          left = Math.round((exportSettings.width - logoWidth) / 2);
          top = padding;
        } else if (settings.position === "custom") {
          // In custom mode, x and y are relative to the preview container.
          // We need to scale them to the export resolution.
          // Note: We'll assume the client sends pre-scaled coordinates for simplicity or handle it here.
          // For now, let's assume the client sends coordinates relative to the export size.
          left = Math.round(settings.x);
          top = Math.round(settings.y);
        }

        composites.push({
          input: logoFinalBuffer,
          top,
          left,
        });
      }

      const outputBuffer = await pipeline.composite(composites).toFormat(exportSettings.format || "png").toBuffer();
      res.set("Content-Type", `image/${exportSettings.format || "png"}`);
      res.send(outputBuffer);
    } catch (err: any) {
      console.error("Export error:", err);
      res.status(500).json({ error: err.message || "Failed to export image" });
    }
  });

  app.delete("/api/history", (req, res) => {
    try {
      db.prepare("DELETE FROM history").run();
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: "Failed to clear history" });
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.join(__dirname, "dist")));
    app.get("*", (req, res) => {
      res.sendFile(path.join(__dirname, "dist", "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
