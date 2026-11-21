-- One list of ledger entry kinds after merging POS (000078), service jobs and
-- people (000091) and payment charges (000100). Each of those migrations
-- re-created the list without the others' kinds; this one runs last and
-- allows all of them. Add new kinds here (in a new migration) from now on,
-- starting from this full list.
ALTER TABLE ledger_entries DROP CONSTRAINT IF EXISTS ledger_entries_source_type_check;
ALTER TABLE ledger_entries ADD CONSTRAINT ledger_entries_source_type_check
    CHECK (source_type IN (
        -- 000050 and earlier
        'money_transaction','sale','purchase','invoice_payment','deposit','wallet_payment',
        'reversal','adjustment','goods_receipt','supplier_bill','supplier_advance',
        'supplier_advance_application','inventory_opening','cogs_sale','inventory_adjustment',
        'inventory_transfer_variance','stock_count_variance','supplier_return','supplier_credit',
        'supplier_refund','inventory_transfer','supplier_bill_reversal','supplier_credit_application',
        'opening_balance','loan_origination','loan_repayment','loan_reversal',
        'investment_event','asset_event','owner_transfer','manual_journal','tax_payment',
        -- 000078 POS and sale returns
        'sales_return','sales_return_stock','pos_till_variance',
        -- 000091 service jobs and people
        'job_deposit','job_deposit_application',
        'pay_run','pay_run_reversal','contractor_payout','salary_slip','gig_payment',
        -- 000100 payment charges
        'payment_charge'
    ));
