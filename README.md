# SEAON ERP — Simple Windows Application

<img width="1680" height="954" alt="screencapture-seaonerp-vercel-app-app-index-html-2026-11-30-12_04_38" src="https://github.com/user-attachments/assets/b155af5b-2f06-4790-ab58-2a5fe4375299" />

<img width="1662" height="941" alt="image" src="https://github.com/user-attachments/assets/24c03bc4-5e5a-4d69-86e7-d55f12d7ba8d" />
<br>

# SEAON ERP - Version 1.00

Welcome to SEAON! This is an all-in-one business software designed specifically for manufacturing, stock management, and warehouse operations. 

Think of SEAON as the "brain" of your factory. It tracks your raw materials, manages your orders, tells your workers what to build, and keeps your warehouse organized—all from one simple web page.

---

## 🚀 How to Start the App (Super Easy)

You do not need to be a programmer to run this. 

**If you are on Windows:**
1. Find the file named `run_seaon_windows.bat` in the folder.
2. **Double-click it.** 
3. A black screen might pop up (this is normal—it is just the app starting up). 
4. Once it says it is running, open your web browser (like Chrome or Edge) and type this into the address bar: `http://127.0.0.1:8000/app/login.html`

### Your Login Details
- **Email:** `admin@seaon.com`
- **Password:** `Admin@123`

*(You can change these later inside the Admin Panel).*

---

## 🖥️ What Can You Do Inside SEAON? (The Main Screens)

When you log in, you will see a menu on the left side. Here is what each button does in plain English:

- **Dashboard:** Your command center. It shows you the health of your business at a glance (like how much stock you have and what needs attention).
- **Inventory:** Where you keep track of all your items. You can add new products, adjust counts if you count stock manually, or receive new stock from suppliers. It will even highlight items that are running low.
- **Orders:** Where you manage what customers have asked for. It handles both "Readymade" items (just grab it from the shelf) and "Manufactured" items (things you need to build).
- **Production:** The to-do list for your factory floor. When you accept a manufacturing order, a "Work Order" is created here.
- **BOM / Materials:** "BOM" stands for Bill of Materials. It is just a recipe. For example, to build one bicycle, you need 2 wheels, 1 frame, and 1 handlebar. This screen tells the system what raw materials are needed to build your finished products.
- **Warehouse:** Tracks the physical movement of goods. It handles receiving new items, storing them, picking them for orders, packing them, and sending them out.
- **Returns:** A simple workflow for when customers send things back (for repair, replacement, or a refund).
- **FIFO Batches:** "FIFO" means "First-In, First-Out." If you bought metal pipes in January and then bought more in March, FIFO ensures you use the January pipes first so nothing gets rusty or expires.
- **Reports:** Quick summaries to help management see how the business is performing.
- **Alerts:** A notification center. It warns you if stock is dangerously low or if items have been sitting in the warehouse for too long without moving.
- **Admin Panel:** The "Boss" screen. (More on this below).

---

## 🛡️ The Admin Panel (For Managers)

To get to the Admin Panel, go to this link: `http://127.0.0.1:8000/app/admin.html`
*(Note: Only Super Admins or Admins can see this page).*

Here, the boss can:
- **Manage Employees:** Create accounts for your staff, turn their access on or off, and give them specific roles (like "Warehouse Staff" or "Sales").
- **Control Permissions:** Decide exactly who is allowed to see the prices, who can delete items, and who can only view the stock.
- **Change Branding:** Change the company name, logo, and colors so it looks like *your* business.
- **Review History:** Check the audit logs to see exactly who did what and when. 
- **Manage Spreadsheets:** If you have old stock lists in Excel, you can upload them here. The system will read them and put the stock into the database automatically.

---

## ⚙️ How the "Brain" of the App Works (Behind the Scenes)

When you double-click that start file, the app does a lot of heavy lifting automatically so you don't have to:
1. It prepares the database (where all your data is saved).
2. It creates your Admin login.
3. It looks in the `Backend/sample_data/` folder, grabs any sample Excel sheets, and puts that fake data into the system so you have something to play with immediately.
4. It groups older stock into those FIFO batches mentioned earlier.
5. It turns on the website.

*(For the tech-savvy: The app runs on a single Python file `Backend/app.py`, uses a simple SQLite database file called `seaon.db`, and hosts both the web pages and the background API).*

---

## 🧠 How Orders and Stock Work Together (The Smart Stuff)

This is where SEAON really shines. It does the math for you to prevent mistakes.

**1. Selling a Manufactured Item (e.g., a Custom Table):**
- When you try to create an order for a table, SEAON looks at the "Recipe" (BOM). It checks: *Do we have enough wood and nails in stock?*
- **If NO:** It refuses the order and sends you an alert saying you are missing materials.
- **If YES:** It accepts the order, subtracts the wood and nails from your inventory, and automatically sends a "Work Order" to the Production team. 

**2. Selling a Readymade Item (e.g., a Chair):**
- SEAON checks the warehouse. If you have 5 chairs and someone orders 2, it immediately subtracts 2 from your stock.

**3. Finishing Production & Shipping:**
- Once the factory finishes making the table, they click "Complete." The system adds the finished table to your warehouse inventory and marks it as "Packed."
- When the truck picks it up, you click "Dispatch," and the system removes the table from your stock.

*Business Tip: In this version, raw materials are subtracted the moment you accept an order. If your factory prefers to subtract materials only when the workers actually start building it, a developer will need to change a small setting before you use this in real life.*

---

## 📧 Sending Order Alerts to Suppliers (Email & WhatsApp)

When someone creates an order, SEAON can automatically email or send a WhatsApp message to your supplier to let them know! 

Don't worry if you haven't set this up yet—the order will still save perfectly fine. 

**How to set it up:**
1. Find the file named `.env.example` in the `Backend` folder. Make a copy of it and name the copy `.env`.
2. Open it and type in your email password or WhatsApp business settings.
3. Restart the app.

*Notes: For Gmail, you have to create an "App Password" in your Google account settings (regular passwords won't work). For WhatsApp, you need a Meta Business account. If you don't set this up, the app will just say "Not Configured" next to the notification. Don't worry—it will never falsely tell you a message was sent if it wasn't.*

---
