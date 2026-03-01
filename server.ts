import express from "express";
import { createServer as createViteServer } from "vite";
import Database from "better-sqlite3";
import path from "path";
import fs from "fs";

const db = new Database("bikes.db");

// Initialize Database
db.exec(`
  CREATE TABLE IF NOT EXISTS bikes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    model_name TEXT NOT NULL,
    brand TEXT NOT NULL,
    year INTEGER NOT NULL,
    price REAL NOT NULL,
    engine_cc INTEGER NOT NULL,
    mileage INTEGER NOT NULL,
    status TEXT DEFAULT 'Available',
    description TEXT,
    main_image TEXT,
    images TEXT, -- JSON array of image URLs
    specs TEXT -- JSON object of specifications
  );

  CREATE TABLE IF NOT EXISTS reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bike_id INTEGER,
    name TEXT NOT NULL,
    rating INTEGER NOT NULL,
    comment TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (bike_id) REFERENCES bikes (id)
  );

  CREATE TABLE IF NOT EXISTS buyers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bike_id INTEGER UNIQUE,
    buyer_name TEXT NOT NULL,
    contact TEXT NOT NULL,
    purchase_date TEXT NOT NULL,
    FOREIGN KEY (bike_id) REFERENCES bikes (id)
  );
`);

// Seed initial data if empty
const bikeCount = db.prepare("SELECT COUNT(*) as count FROM bikes").get() as { count: number };
if (bikeCount.count === 0) {
  const insertBike = db.prepare(`
    INSERT INTO bikes (model_name, brand, year, price, engine_cc, mileage, status, description, main_image, images, specs)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insertBike.run(
    "Yamaha R15 V4", "Yamaha", 2023, 185000, 155, 45, "Available",
    "The Yamaha R15 V4 is the fourth generation of the legendary R15. It comes with a 155cc liquid-cooled engine and traction control.",
    "https://images.unsplash.com/photo-1558981403-c5f9899a28bc?q=80&w=1000",
    JSON.stringify(["https://images.unsplash.com/photo-1558981403-c5f9899a28bc?q=80&w=1000", "https://images.unsplash.com/photo-1558981806-ec527fa84c39?q=80&w=1000"]),
    JSON.stringify({ "Top Speed": "140 km/h", "Weight": "142 kg", "Fuel Tank": "11L" })
  );

  insertBike.run(
    "Royal Enfield Classic 350", "Royal Enfield", 2022, 215000, 349, 35, "Available",
    "The Classic 350 is a timeless masterpiece that combines vintage style with modern performance.",
    "https://images.unsplash.com/photo-1599819811279-d5ad9cccf838?q=80&w=1000",
    JSON.stringify(["https://images.unsplash.com/photo-1599819811279-d5ad9cccf838?q=80&w=1000"]),
    JSON.stringify({ "Torque": "27 Nm", "Weight": "195 kg", "Fuel Tank": "13L" })
  );

  insertBike.run(
    "KTM Duke 390", "KTM", 2023, 310000, 373, 25, "Sold",
    "The KTM 390 Duke is a pure example of what draws so many to the thrill of street motorcycling.",
    "https://images.unsplash.com/photo-1568772585407-9361f9bf3a87?q=80&w=1000",
    JSON.stringify(["https://images.unsplash.com/photo-1568772585407-9361f9bf3a87?q=80&w=1000"]),
    JSON.stringify({ "Power": "43.5 PS", "Weight": "171 kg", "Fuel Tank": "13.4L" })
  );

  db.prepare("INSERT INTO buyers (bike_id, buyer_name, contact, purchase_date) VALUES (?, ?, ?, ?)").run(
    3, "John Doe", "9876543210", "2024-02-15"
  );
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json());

  // API Routes
  app.get("/api/bikes", (req, res) => {
    const bikes = db.prepare(`
      SELECT b.*, bu.buyer_name, bu.contact as buyer_contact, bu.purchase_date 
      FROM bikes b 
      LEFT JOIN buyers bu ON b.id = bu.bike_id
    `).all();
    res.json(bikes.map(b => ({
      ...b,
      images: JSON.parse(b.images as string),
      specs: JSON.parse(b.specs as string)
    })));
  });

  app.get("/api/bikes/:id", (req, res) => {
    const bike = db.prepare(`
      SELECT b.*, bu.buyer_name, bu.contact as buyer_contact, bu.purchase_date 
      FROM bikes b 
      LEFT JOIN buyers bu ON b.id = bu.bike_id
      WHERE b.id = ?
    `).get(req.params.id) as any;
    
    if (!bike) return res.status(404).json({ error: "Bike not found" });
    
    const reviews = db.prepare("SELECT * FROM reviews WHERE bike_id = ? ORDER BY created_at DESC").all(req.params.id);
    
    res.json({
      ...bike,
      images: JSON.parse(bike.images),
      specs: JSON.parse(bike.specs),
      reviews
    });
  });

  app.post("/api/bikes", (req, res) => {
    const { model_name, brand, year, price, engine_cc, mileage, description, main_image, images, specs } = req.body;
    const info = db.prepare(`
      INSERT INTO bikes (model_name, brand, year, price, engine_cc, mileage, description, main_image, images, specs)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(model_name, brand, year, price, engine_cc, mileage, description, main_image, JSON.stringify(images), JSON.stringify(specs));
    res.json({ id: info.lastInsertRowid });
  });

  app.put("/api/bikes/:id", (req, res) => {
    const { model_name, brand, year, price, engine_cc, mileage, description, main_image, images, specs, status } = req.body;
    db.prepare(`
      UPDATE bikes SET model_name = ?, brand = ?, year = ?, price = ?, engine_cc = ?, mileage = ?, description = ?, main_image = ?, images = ?, specs = ?, status = ?
      WHERE id = ?
    `).run(model_name, brand, year, price, engine_cc, mileage, description, main_image, JSON.stringify(images), JSON.stringify(specs), status, req.params.id);
    res.json({ success: true });
  });

  app.delete("/api/bikes/:id", (req, res) => {
    db.prepare("DELETE FROM reviews WHERE bike_id = ?").run(req.params.id);
    db.prepare("DELETE FROM buyers WHERE bike_id = ?").run(req.params.id);
    db.prepare("DELETE FROM bikes WHERE id = ?").run(req.params.id);
    res.json({ success: true });
  });

  app.post("/api/bikes/:id/sell", (req, res) => {
    const { buyer_name, contact, purchase_date } = req.body;
    const bikeId = req.params.id;
    
    const transaction = db.transaction(() => {
      db.prepare("UPDATE bikes SET status = 'Sold' WHERE id = ?").run(bikeId);
      db.prepare("INSERT INTO buyers (bike_id, buyer_name, contact, purchase_date) VALUES (?, ?, ?, ?)").run(bikeId, buyer_name, contact, purchase_date);
    });
    
    transaction();
    res.json({ success: true });
  });

  app.post("/api/bikes/:id/reviews", (req, res) => {
    const { name, rating, comment } = req.body;
    db.prepare("INSERT INTO reviews (bike_id, name, rating, comment) VALUES (?, ?, ?, ?)").run(req.params.id, name, rating, comment);
    res.json({ success: true });
  });

  app.get("/api/reviews", (req, res) => {
    const reviews = db.prepare(`
      SELECT r.*, b.model_name 
      FROM reviews r 
      JOIN bikes b ON r.bike_id = b.id 
      ORDER BY r.created_at DESC
    `).all();
    res.json(reviews);
  });

  app.post("/api/admin/login", (req, res) => {
    const { username, password } = req.body;
    if (username === "admin" && password === "admin123") {
      res.json({ success: true, token: "fake-jwt-token" });
    } else {
      res.status(401).json({ error: "Invalid credentials" });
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
    app.use(express.static("dist"));
    app.get("*", (req, res) => {
      res.sendFile(path.resolve("dist/index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
