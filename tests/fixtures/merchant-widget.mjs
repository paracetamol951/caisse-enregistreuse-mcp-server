// Fictional French bakery. Only used for a local, offline preview and rendering tests.
import { fixtures } from './essential-widget.mjs';
const current={from:'2026-11-16',to:'2026-11-22',days:7,includes_open_day:false};
const prior={from:'2026-11-09',to:'2026-11-15',days:7,includes_open_day:false};
const clock={current,cash_register_id:null,currency:'EUR',business_day:'2026-11-23',opening_time:'05:00:00',timezone:'Europe/Paris'};
const labels=['monday','tuesday','wednesday','thursday','friday','saturday','sunday'];
const net=['815.00','985.50','760.00','1082.50','1355.00','1618.50','1644.00'];
const receipts=[103,109,91,153,167,196,230];
const sales=net.map((a,i)=>({date:'2026-11-'+(16+i),net_sales_amount:a,sale_count:receipts[i],refund_count:i===4?1:0,
    gross_sales_amount:i===4?'1383.00':a,refund_amount:i===4?'-28.00':'0.00'}));
const register=(id,amount,count)=>({cash_register_id:id,net_sales_amount:amount,sale_count:count,refund_count:id===1?1:0,
    gross_sales_amount:id===1?'5116.50':amount,refund_amount:id===1?'-28.00':'0.00'});
const period={from:current.from,to:current.to,start_at:current.from+'T05:00:00+01:00',end_at_exclusive:'2026-11-23T05:00:00+01:00'};
const change=(v,p)=>({current:String(v),previous:String(p),delta:(v-p).toFixed(2),change_percent:p>0?((v-p)*100/p).toFixed(2):null});
const products=[['Pain de campagne',1480,1000,296,200],['Brioche à partager',810,1152,90,128],
    ['Croissant au beurre',1008,756,672,504],['Tarte aux pommes',660,864,55,72],['Pain aux noix',432,264,72,44],
    ['Focaccia au romarin',150,0,30,0],['Pain au chocolat',756,720,420,400]];
const salesByHour=[0,0,0,0,0,0,108,406,668,750,516,933,1315,1128,612,150,214,566,614,280.5,0,0,0,0];
const orders=[0,0,0,0,0,0,14,74,78,94,59,118,154,119,82,17,28,69,99,45,0,0,0,0];
const amount=values=>values.reduce((a,b)=>a+Number(b),0);
salesByHour[12]+=amount(net)-amount(salesByHour);
orders[12]+=amount(receipts)+1-amount(orders);
export const merchantFixtures={
    ...fixtures,
    patterns:{...clock,totals_match:true,weekdays:{status:'complete',by_weekday:labels.map((weekday,i)=>({
        weekday,occurrences:1,days_with_orders:1,sale_count:receipts[i],refund_count:sales[i].refund_count,
        net_sales_amount:net[i],average_net_sales_amount:net[i]})),best_by_average_net_sales:['sunday'],net_sales_difference:'0.00'},
        hours:{status:'complete',by_local_hour:salesByHour.map((v,i)=>({hour:String(i).padStart(2,'0'),net_sales_amount:v.toFixed(2),order_count:orders[i]})),
            best_by_net_sales:['12'],busiest_by_order_count:['12']}},
    changes:{...clock,previous:prior,comparison_basis:'previous_days',metric:'net_sales_amount',direction:'all',
        complete:true,compared_count:7,matching_count:7,unknown_count:0,unattributed_count:0,truncated:false,
        current_coverage:{groups:7,rows_read:7,complete:true},previous_coverage:{groups:6,rows_read:6,complete:true},
        data:products.map(([product_name,v,p,n,m],i)=>({product_name,key:String(31+i),presence:p?'both':'current_only',
            net_sales_amount:change(v,p),quantity:change(n,m)}))},
    vat:{summary:{currency:'EUR',timezone:'Europe/Paris',period,business_day:{opening_time:'05:00:00',date_field:'datevaleur'},
        cash_register_id:null,order_count:1050,complete:true,unallocated_order_count:0,rounding_adjustment:'0.00',
        totals:{net_amount:'7739.81',vat_amount:'520.69',gross_amount:'8260.50'}},data:[
            {kind:'standard',rate:'5.50',taxable_amount:'5639.81',net_amount:'5639.81',vat_amount:'310.19',gross_amount:'5950.00',order_count:814},
            {kind:'standard',rate:'10.00',taxable_amount:'2095.00',net_amount:'2095.00',vat_amount:'209.50',gross_amount:'2304.50',order_count:235},
            {kind:'standard',rate:'20.00',taxable_amount:'5.00',net_amount:'5.00',vat_amount:'1.00',gross_amount:'6.00',order_count:1}]},
    totals:{currency:'EUR',timezone:'Europe/Paris',period,business_day:{opening_time:'05:00:00',date_field:'datevaleur'},
        totals:{gross_sales_amount:'8288.50',refund_amount:'-28.00',net_sales_amount:'8260.50',sale_count:amount(receipts),refund_count:1},
        by_business_day:sales,by_cash_register:[register(1,'5088.50',621),register(2,'3172.00',428)],
        by_payment_method:[{payment_method_id:1,payment_type_id:1,payment_count:719,applied_amount:'6030.50'},
            {payment_method_id:2,payment_type_id:2,payment_count:330,applied_amount:'2230.00'}]},
};
