CREATE VIEW stock_view AS
SELECT sku, on_hand - reserved AS available
FROM inventory;
