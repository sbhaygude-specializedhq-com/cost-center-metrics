import express from "express";
import cors from "cors";
import pkg from "pg";
import fs from "fs";
import path from "path";

const { Pool } = pkg;
const app = express();
app.use(cors());
app.use(express.json());

const sslCertPath = path.resolve("./server/global-bundle 1.pem");

// PostgreSQL connection
const pool = new Pool({
  user: "sbhaygude",
  host: "metroone-dev-instance.cun5mdwfwnpm.us-east-1.rds.amazonaws.com",
  database: "metroone_dev",
  password: "P@ssword!",
  port: 5432,
  ssl: {
    ca: fs.readFileSync(sslCertPath).toString(),
    rejectUnauthorized: true,
  },
});

/* Customers */
app.get("/customers", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT DISTINCT cost_center_customer_name
      FROM dwh.contractual_metrics_static_table
      ORDER BY cost_center_customer_name ASC;
    `);
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).send("Database error");
  }
});

/* Cost Centers */
app.get("/cost-centers/:customer", async (req, res) => {
  try {
    const { customer } = req.params;
    const result = await pool.query(
      `SELECT cost_center_full_path
       FROM dwh.contractual_metrics_static_table
       WHERE cost_center_customer_name = $1
       ORDER BY cost_center_full_path ASC`,
      [customer]
    );
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).send("Database error");
  }
});

/* Latest Row */
app.get("/latest/:customer/:costCenter", async (req, res) => {
  try {
    const { customer, costCenter } = req.params;
    const result = await pool.query(
      `SELECT *
       FROM dwh.contractual_metrics_static_table
       WHERE cost_center_customer_name = $1
         AND cost_center_full_path = $2
       ORDER BY effective_date DESC
       LIMIT 1`,
      [customer, costCenter]
    );
    res.json(result.rows[0] || null);
  } catch (err) {
    console.error(err);
    res.status(500).send("Database error");
  }
});

/* Full History */
app.get("/history/:customer/:costCenter", async (req, res) => {
  try {
    const { customer, costCenter } = req.params;
    const result = await pool.query(
      `SELECT *
       FROM dwh.contractual_metrics_static_table
       WHERE cost_center_customer_name = $1
         AND cost_center_full_path = $2
       ORDER BY effective_date DESC`,
      [customer, costCenter]
    );
    const historyRows = result.rows.map((r) => ({
      customer: r.cost_center_customer_name,
      costCenter: r.cost_center_full_path,
      contractualHours: r.contractual_hours_per_week,
      payRate: r.approved_max_pay_rate,
      billRate: r.approved_bill_rate,
      effectiveDate: r.effective_date ? r.effective_date.toISOString().substring(0, 10) : null,
      enteredAt: r.entered_at ? r.entered_at.toISOString() : null, // full timestamp with timezone
    }));
    res.json(historyRows);
  } catch (err) {
    console.error(err);
    res.status(500).send("Database error");
  }
});

/* Save Row */
app.post("/save", async (req, res) => {
  try {
    const { customer, costCenter, contractualHours, payRate, billRate, effectiveDate } = req.body;

    // Check if row with same effective_date already exists
    const existing = await pool.query(
      `SELECT *
       FROM dwh.contractual_metrics_static_table
       WHERE cost_center_customer_name = $1
         AND cost_center_full_path = $2
         AND effective_date = $3
       LIMIT 1`,
      [customer, costCenter, effectiveDate]
    );

    // If row exists, check if values are identical
    if (existing.rows.length > 0) {
      const row = existing.rows[0];
      if (
        row.contractual_hours_per_week === contractualHours &&
        Number(row.approved_max_pay_rate) === Number(payRate) &&
        Number(row.approved_bill_rate) === Number(billRate)
      ) {
        return res.json({ success: false, message: "Same values already exist." });
      }

      // Update existing row with new values and CT timestamp
      await pool.query(
        `UPDATE dwh.contractual_metrics_static_table
         SET contractual_hours_per_week = $1,
             approved_max_pay_rate = $2,
             approved_bill_rate = $3,
             entered_at = (CURRENT_TIMESTAMP AT TIME ZONE 'America/Chicago')
         WHERE cost_center_customer_name = $4
           AND cost_center_full_path = $5
           AND effective_date = $6`,
        [contractualHours, payRate, billRate, customer, costCenter, effectiveDate]
      );

      return res.json({ success: true, message: "Row updated." });
    }

    // Insert new row with CT timestamp
    await pool.query(
      `INSERT INTO dwh.contractual_metrics_static_table
       (cost_center_customer_name, cost_center_full_path, contractual_hours_per_week, approved_max_pay_rate, approved_bill_rate, effective_date, entered_at)
       VALUES ($1, $2, $3, $4, $5, $6, (CURRENT_TIMESTAMP AT TIME ZONE 'America/Chicago'))`,
      [customer, costCenter, contractualHours, payRate, billRate, effectiveDate]
    );

    res.json({ success: true, message: "Row inserted." });
  } catch (err) {
    console.error(err);
    res.status(500).send("Database error");
  }
});

app.listen(4000, () => console.log("API running at http://localhost:4000"));
