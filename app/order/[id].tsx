import { logger } from '@/lib/logger';
import {loadTicketSellers,TicketSeller} from '@/lib/ticket-seller';
import {Image} from 'expo-image';
import React from 'react';
import { ActivityIndicator, Alert, Modal, SafeAreaView, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { ArrowLeft, QrCode, XCircle } from 'lucide-react-native';
import QRCode from 'react-native-qrcode-svg';
import { useLocalSearchParams, useRouter } from 'expo-router';
import Colors from '@/constants/colors';
import { orderService } from '@/lib/database';
import { supabase } from '@/lib/supabase';
import { useFocusEffect } from '@react-navigation/native';

const money=(value:unknown,currency='USD')=>{try{return new Intl.NumberFormat(undefined,{style:'currency',currency}).format(Number(value||0));}catch{return `${currency} ${Number(value||0).toFixed(2)}`;}};
const itemType=(item:any)=>{const raw=String(item.receipt_kind||item.ticket_type||item.type||'product').toLowerCase();if(raw.includes('reservation')||raw.includes('table'))return 'Table reservation';if(raw.includes('ticket'))return 'Ticket';return 'Product';};
const Row=({label,value}:{label:string;value:React.ReactNode})=><View style={styles.row}><Text style={styles.label}>{label}</Text><Text style={styles.value}>{value||'—'}</Text></View>;
export default function OrderDetailsScreen(){
 const router=useRouter(); const {id,role}=useLocalSearchParams<{id:string;role?:string}>(); const isBusiness=role==='business';
 const [order,setOrder]=React.useState<any>(null),[receipts,setReceipts]=React.useState<any[]>([]),[buyer,setBuyer]=React.useState<any>(null),[loading,setLoading]=React.useState(true),[saving,setSaving]=React.useState(false),[error,setError]=React.useState('');
 const [seller,setSeller]=React.useState<TicketSeller|undefined>();
 const [tableBookings,setTableBookings]=React.useState<any[]>([]);
 const [cancelVisible,setCancelVisible]=React.useState(false),[cancelReason,setCancelReason]=React.useState('');
 const load=React.useCallback(async()=>{
  if(!id)return;
  setLoading(true);setError('');setOrder(null);setReceipts([]);setTableBookings([]);setSeller(undefined);setBuyer(null);
  const optional=async<T,>(label:string,work:()=>Promise<T>,fallback:T):Promise<T>=>{
   try{return await work();}catch(e){logger.warn(`[order] ${label} unavailable`,e);return fallback;}
  };
  try{
   const data:any=await orderService.getOrder(id);setOrder(data);
   const rs=await optional<any[]>('receipts',async()=>{
    const result=await supabase.from('ticket_receipts').select('*').eq('order_id',id).order('issued_at');
    if(result.error)throw result.error;return result.data||[];
   },[]);setReceipts(rs);
   const bookings=await optional<any[]>('table bookings',async()=>{
    // Select existing columns across schema versions; checked_in_at is optional.
    const result=await supabase.from('event_table_bookings').select('*').eq('order_id',id).eq('state','confirmed').order('created_at');
    if(result.error)throw result.error;return result.data||[];
   },[]);
   const events=await optional<any[]>('events',async()=>{
    const ids=Array.from(new Set(bookings.map(b=>b.event_id).filter(Boolean)));
    if(!ids.length)return [];
    const result=await supabase.from('events').select('id,event_name,start_date,end_date,location_name').in('id',ids);
    if(result.error)throw result.error;return result.data||[];
   },[]);
   const eventById=new Map(events.map(event=>[event.id,event]));
   setTableBookings(bookings.map(booking=>({...booking,event:eventById.get(booking.event_id)})));
   setSeller(await optional('seller',async()=>{const sellerId=data.business_id||rs[0]?.owner_id;return (await loadTicketSellers(supabase,[sellerId])).get(sellerId);},undefined));
   if(data?.user_id)setBuyer(await optional('buyer',async()=>{
    const result=await supabase.from('profiles').select('id,full_name,username,email,avatar_url,business_name').eq('id',data.user_id).maybeSingle();
    if(result.error)throw result.error;return result.data;
   },null));
  }catch(e){logger.error('[order] failed to load',e);setError(e && typeof e==='object' && 'message' in e ? String(e.message):'Unable to load order.');}
  finally{setLoading(false);}
 },[id]);
 useFocusEffect(React.useCallback(()=>{void load();},[load]));
 React.useEffect(()=>{const channel=supabase.channel(`order-detail-${id}`).on('postgres_changes',{event:'*',schema:'public',table:'orders',filter:`id=eq.${id}`},()=>{void load();}).on('postgres_changes',{event:'*',schema:'public',table:'ticket_receipts',filter:`order_id=eq.${id}`},()=>{void load();}).on('postgres_changes',{event:'*',schema:'public',table:'event_table_bookings',filter:`order_id=eq.${id}`},()=>{void load();}).subscribe();return()=>{void supabase.removeChannel(channel);};},[id,load]);
 const executeCancellation=async(reason:string)=>{setSaving(true);try{await orderService.manageBusinessOrder(String(id),'cancelled',reason);setCancelVisible(false);setCancelReason('');await load();}catch(e){Alert.alert('Order not updated',e instanceof Error?e.message:'Please try again.');}finally{setSaving(false);}};
 if(loading)return <SafeAreaView style={styles.container}><View style={styles.center}><ActivityIndicator color={Colors.dark.primary} size="large"/></View></SafeAreaView>;
 if(error||!order)return <SafeAreaView style={styles.container}><View style={styles.header}><TouchableOpacity onPress={()=>router.back()}><ArrowLeft color="#fff"/></TouchableOpacity><Text style={styles.title}>Order</Text><View style={{width:24}}/></View><View style={styles.center}><Text style={styles.error}>{error||'Order not found'}</Text></View></SafeAreaView>;
 const items=receipts.length?receipts:(Array.isArray(order.items)?order.items:[]), isOpen=['open','partially_completed','confirmed'].includes(order.status);
 return <SafeAreaView style={styles.container}><View style={styles.header}><TouchableOpacity onPress={()=>router.back()}><ArrowLeft color="#fff"/></TouchableOpacity><View><Text style={styles.title}>{order.order_number||'Order details'}</Text><Text style={styles.subtitle}>{String(order.status).replace(/_/g, ' ').toUpperCase()}</Text></View><View style={{width:24}}/></View><ScrollView contentContainerStyle={styles.content}>
  {order.payment_status==='paid'&&receipts.map(receipt=><View key={receipt.id} style={[styles.card,{marginBottom:16}]}>
   {!!receipt.ticket_image_url&&<Image source={{uri:receipt.ticket_image_url}} style={{width:'100%',height:140,borderRadius:12,marginBottom:12}} contentFit="cover"/>}
   <Text style={styles.itemName}>{receipt.event_name||receipt.ticket_title}</Text>
   <Row label="Event date" value={receipt.event_start_date?new Date(receipt.event_start_date).toLocaleString():null}/>
   <Row label="Venue" value={receipt.location_name}/><Row label="Category" value={receipt.ticket_title}/>
   <Row label="Ticket number" value={receipt.id}/>
   <Row label="Ticket holder" value={buyer?.full_name||buyer?.username}/>
   {!!receipt.qr_code_data&&<View style={{alignItems:'center',paddingVertical:16}}><QRCode value={receipt.qr_code_data} size={230} quietZone={12} backgroundColor="#fff" color="#0A0A0F"/><Text style={[styles.qrText,{marginTop:12}]}>{receipt.redeemed_at?'Already redeemed':receipt.is_active===false?'Inactive ticket':'Present this QR code at the entrance'}</Text></View>}
  </View>)}
  {order.payment_status==='paid'&&tableBookings.map((booking:any)=><View key={booking.id} style={[styles.card,{marginBottom:16,alignItems:'center'}]}>
   <Text style={[styles.itemKind,{alignSelf:'flex-start'}]}>TABLE RESERVATION</Text>
   <Text style={[styles.itemName,{alignSelf:'flex-start'}]}>{booking.table_name}</Text>
   <Row label="Event" value={booking.event?.event_name}/>
   <Row label="Date and time" value={booking.event?.start_date?new Date(booking.event.start_date).toLocaleString():null}/>
   <Row label="Venue" value={booking.event?.location_name}/>
   <Row label="Guests" value={booking.seats}/>
   {booking.qr_code?<><QRCode value={booking.qr_code} size={230} quietZone={12} backgroundColor="#fff" color="#0A0A0F"/><Text style={[styles.qrText,{marginTop:12}]}>{booking.checked_in_at?'Already checked in':'Present this reservation QR code at the entrance'}</Text></>:<Text style={styles.qrText}>Reservation QR code unavailable</Text>}
  </View>)}
  <Text style={styles.sectionTitle}>Sold by</Text><View style={styles.card}>
   <Text style={styles.itemName}>{seller?.name||'Business details unavailable'}</Text>
   {!!seller?.username&&<Row label="Business" value={`@${seller.username}`}/>}
   {!!seller?.address&&<Row label="Address" value={seller.address}/>}
   {!!seller?.phone&&<Row label="Phone" value={seller.phone}/>}
   {!!seller?.website&&<Row label="Website" value={seller.website}/>}
  </View>
  <Text style={styles.sectionTitle}>Order information</Text><View style={styles.card}><Row label="Order number" value={order.order_number}/><Row label="Purchased" value={new Date(order.created_at).toLocaleString()}/><Row label="Order status" value={String(order.status).replace(/_/g, ' ').toUpperCase()}/><Row label="Payment status" value={String(order.payment_status||'unknown').toUpperCase()}/><Row label="Payment method" value={order.payment_method}/><Row label="Transaction reference" value={order.transaction_reference||order.payment_transaction_id||order.payment_reference}/></View>
  {!isBusiness&&order.payment_status==='pending'&&order.payment_metadata?.checkout_version==='voucher_v2'&&<TouchableOpacity disabled={saving} style={styles.scan} onPress={async()=>{setSaving(true);try{const {data,error}=await supabase.functions.invoke('checkout-reconcile',{body:{orderId:order.id}});if(error)throw error;if(!data?.success)Alert.alert('Payment status',data?.cancelled?'The payment was cancelled.':'Payment is still pending verification.');await load();}catch{Alert.alert('Unable to verify payment','Please try again later.');}finally{setSaving(false);}}}><Text style={styles.scanText}>{saving?'Checking payment…':'Check payment status'}</Text></TouchableOpacity>}
  {isBusiness&&<><Text style={styles.sectionTitle}>Customer</Text><View style={styles.card}><Row label="Name" value={buyer?.full_name||buyer?.username||'Private customer'}/><Row label="User ID" value={order.user_id}/></View></>}
  <Text style={styles.sectionTitle}>What was paid for</Text><View style={styles.card}>{items.map((item:any,index:number)=><View key={item.id||index} style={index?styles.itemBorder:undefined}><Text style={styles.itemKind}>{itemType(item)}</Text><Text style={styles.itemName}>{item.ticket_title||item.name||item.productName||'Item'}</Text>{item.description&&<Text style={styles.itemDescription}>{item.description}</Text>}{item.event_name&&<Text style={styles.itemEvent}>{item.event_name}</Text>}<Row label="Quantity" value={Math.max(1,Number(item.quantity||1))}/><Row label="Unit price" value={money(item.unit_price||item.price,item.currency||order.currency)}/><Row label="Subtotal" value={money(item.total_price||Number(item.unit_price||item.price||0)*Number(item.quantity||1),item.currency||order.currency)}/></View>)}{order.payment_metadata?.checkout_version==='voucher_v2' && <>
 <Row label="Original price" value={money(order.payment_metadata.original_subtotal,order.currency)} />
 <Row label="Service markup (4%)" value={money(order.payment_metadata.markup_amount,order.currency)} />
 <Row label="Voucher discount" value={`-${money(order.discount_amount,order.currency)}`} />
 <Row label="Voucher" value={order.payment_metadata.voucher_code} />
 </>}
 <View style={styles.total}><Text style={styles.totalLabel}>{order.payment_status==='paid'?'Total paid':'Amount due'}</Text><Text style={styles.totalValue}>{money(order.total_amount??items.reduce((n:number,i:any)=>n+Number(i.total_price||0),0),order.currency||items[0]?.currency)}</Text></View></View>
  {order.cancellation_reason&&<View style={styles.cancelInfo}><Text style={styles.cancelTitle}>Cancellation reason</Text><Text style={styles.cancelText}>{order.cancellation_reason}</Text></View>}
  {isBusiness&&isOpen&&<View style={styles.actions}><TouchableOpacity disabled={saving} onPress={()=>setCancelVisible(true)} style={[styles.action,styles.cancel]}><XCircle color="#fff" size={19}/><Text style={styles.actionText}>Cancel order</Text></TouchableOpacity></View>}
  {isBusiness&&<TouchableOpacity style={styles.scan} onPress={()=>router.push({pathname:'/scan-qr',params:{mode:'redeem'}})}><QrCode color={Colors.dark.primaryLight}/><Text style={styles.scanText}>Scan customer QR code</Text></TouchableOpacity>}
 </ScrollView><Modal visible={cancelVisible} transparent animationType="fade" onRequestClose={()=>setCancelVisible(false)}><View style={styles.modalShade}><View style={styles.modalCard}><Text style={styles.modalTitle}>Cancel order</Text><Text style={styles.modalCopy}>Give the customer a clear reason. Any refund must be recorded separately.</Text><TextInput value={cancelReason} onChangeText={setCancelReason} placeholder="Cancellation reason" placeholderTextColor={Colors.dark.caption} style={styles.reasonInput} multiline maxLength={300}/><View style={styles.modalActions}><TouchableOpacity style={styles.modalSecondary} onPress={()=>setCancelVisible(false)}><Text style={styles.modalSecondaryText}>Keep order</Text></TouchableOpacity><TouchableOpacity disabled={!cancelReason.trim()||saving} style={[styles.modalDanger,(!cancelReason.trim()||saving)&&styles.disabled]} onPress={()=>void executeCancellation(cancelReason)}><Text style={styles.actionText}>{saving?'Canceling…':'Cancel order'}</Text></TouchableOpacity></View></View></View></Modal></SafeAreaView>;
}
const styles=StyleSheet.create({container:{flex:1,backgroundColor:Colors.dark.background},header:{height:68,paddingHorizontal:18,flexDirection:'row',alignItems:'center',justifyContent:'space-between',borderBottomWidth:1,borderBottomColor:Colors.dark.divider},title:{color:'#fff',fontSize:18,fontWeight:'800',textAlign:'center'},subtitle:{color:Colors.dark.primaryLight,fontSize:10,fontWeight:'800',textAlign:'center',marginTop:3},content:{padding:16,paddingBottom:48},sectionTitle:{color:Colors.dark.subtext,fontSize:12,fontWeight:'800',textTransform:'uppercase',letterSpacing:.7,marginTop:16,marginBottom:8},card:{backgroundColor:Colors.dark.card,borderRadius:16,padding:16},row:{flexDirection:'row',justifyContent:'space-between',gap:16,paddingVertical:7},label:{color:Colors.dark.caption,fontSize:13,flex:1},value:{color:Colors.dark.text,fontSize:13,fontWeight:'600',flex:1.35,textAlign:'right'},itemKind:{color:Colors.dark.primaryLight,fontSize:11,fontWeight:'800',textTransform:'uppercase',letterSpacing:.6,marginBottom:4},itemName:{color:'#fff',fontSize:16,fontWeight:'800',marginBottom:2},itemDescription:{color:Colors.dark.subtext,fontSize:12,lineHeight:17,marginBottom:5},itemEvent:{color:Colors.dark.primaryLight,fontSize:12,marginBottom:6},itemBorder:{borderTopWidth:1,borderTopColor:Colors.dark.divider,paddingTop:14,marginTop:12},total:{borderTopWidth:1,borderTopColor:Colors.dark.divider,marginTop:12,paddingTop:15,flexDirection:'row',justifyContent:'space-between'},totalLabel:{color:'#fff',fontSize:16,fontWeight:'700'},totalValue:{color:'#fff',fontSize:19,fontWeight:'900'},qrCard:{backgroundColor:Colors.dark.card,borderRadius:18,padding:20,alignItems:'center'},qrNote:{flexDirection:'row',alignItems:'center',gap:8,marginTop:14},qrText:{color:Colors.dark.subtext,fontSize:12},actions:{flexDirection:'row',gap:10,marginTop:22},action:{flex:1,minHeight:48,borderRadius:13,flexDirection:'row',alignItems:'center',justifyContent:'center',gap:7},complete:{backgroundColor:'#059669'},cancel:{backgroundColor:'#DC2626'},actionText:{color:'#fff',fontWeight:'800',fontSize:13},scan:{height:52,borderRadius:14,borderWidth:1,borderColor:Colors.dark.primary,marginTop:12,flexDirection:'row',alignItems:'center',justifyContent:'center',gap:9},scanText:{color:Colors.dark.primaryLight,fontWeight:'800'},cancelInfo:{backgroundColor:'#451A1A',padding:16,borderRadius:14,marginTop:16},cancelTitle:{color:'#FCA5A5',fontWeight:'800'},cancelText:{color:'#FECACA',marginTop:5},center:{flex:1,alignItems:'center',justifyContent:'center'},error:{color:Colors.dark.error},modalShade:{flex:1,backgroundColor:'rgba(0,0,0,.75)',justifyContent:'center',padding:22},modalCard:{backgroundColor:Colors.dark.surface,borderRadius:18,padding:20},modalTitle:{color:'#fff',fontSize:20,fontWeight:'900'},modalCopy:{color:Colors.dark.subtext,fontSize:13,lineHeight:19,marginTop:7},reasonInput:{minHeight:96,color:'#fff',backgroundColor:Colors.dark.card,borderRadius:12,padding:13,marginTop:16,textAlignVertical:'top'},modalActions:{flexDirection:'row',gap:10,marginTop:16},modalSecondary:{flex:1,height:46,alignItems:'center',justifyContent:'center'},modalSecondaryText:{color:Colors.dark.subtext,fontWeight:'800'},modalDanger:{flex:1,height:46,borderRadius:12,backgroundColor:'#DC2626',alignItems:'center',justifyContent:'center'},disabled:{opacity:.45}});
