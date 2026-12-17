import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import EntryScreen from './src/screens/EntryScreen';
import AdminLoginScreen from './src/screens/AdminLoginScreen';
import AdminDashboardScreen from './src/screens/AdminDashboardScreen';
import AdminRecoveryTasksScreen from './src/screens/AdminRecoveryTasksScreen';
import AdminRecoveryStatusScreen from './src/screens/AdminRecoveryStatusScreen';
import AdminRecoveryRegisterScreen from './src/screens/AdminRecoveryRegisterScreen';
import AdminLoanDetailsScreen from './src/screens/AdminLoanDetailsScreen';
import AdminCustomerDetailsScreen from './src/screens/AdminCustomerDetailsScreen';
import AdminAssignTasksScreen from './src/screens/AdminAssignTasksScreen';
import AdminAssignCustomerScreen from './src/screens/AdminAssignCustomerScreen';
import AdminAssignConfirmScreen from './src/screens/AdminAssignConfirmScreen';
import AdminAssignmentHistoryScreen from './src/screens/AdminAssignmentHistoryScreen';
import AdminReportsScreen from './src/screens/AdminReportsScreen';
import AdminFollowUpsScreen from './src/screens/AdminFollowUpsScreen';
import LoginScreen from './src/screens/LoginScreen';
import DashboardScreen from './src/screens/DashboardScreen';
import StaffFollowUpsScreen from './src/screens/StaffFollowUpsScreen';
import TasksScreen from './src/screens/TasksScreen';
import StaffAdminTaskDetailsScreen from './src/screens/StaffAdminTaskDetailsScreen';
import StartRecoveryScreen from './src/screens/StartRecoveryScreen';
import ActiveRecoveryScreen from './src/screens/ActiveRecoveryScreen';
import CompleteScreen from './src/screens/CompleteScreen';
import ProfileScreen from './src/screens/ProfileScreen';
import RecoveriesPerDayScreen from './src/screens/RecoveriesPerDayScreen';

const Stack = createNativeStackNavigator();

export default function App() {
  return (
    <SafeAreaProvider>
      <NavigationContainer>
        <Stack.Navigator initialRouteName="Entry">
          {/* Entry Screen (ADMIN / STAFF) */}
          <Stack.Screen
            name="Entry"
            component={EntryScreen}
            options={{ headerShown: false }}
          />

          {/* Admin Authentication & Dashboard */}
          <Stack.Screen
            name="AdminLogin"
            component={AdminLoginScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="AdminDashboard"
            component={AdminDashboardScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="AdminRecoveryTasks"
            component={AdminRecoveryTasksScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="AdminRecoveryStatus"
            component={AdminRecoveryStatusScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="AdminRecoveryRegister"
            component={AdminRecoveryRegisterScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="AdminLoanDetails"
            component={AdminLoanDetailsScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="AdminCustomerDetails"
            component={AdminCustomerDetailsScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="AdminAssignTasks"
            component={AdminAssignTasksScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="AdminAssignCustomer"
            component={AdminAssignCustomerScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="AdminAssignConfirm"
            component={AdminAssignConfirmScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="AdminAssignmentHistory"
            component={AdminAssignmentHistoryScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="AdminReports"
            component={AdminReportsScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="AdminFollowUps"
            component={AdminFollowUpsScreen}
            options={{ headerShown: false }}
          />

          {/* Mobile OTP Authentication */}
          <Stack.Screen
            name="Login"
            component={LoginScreen}
            options={{ headerShown: false }}
          />

          {/* Main Dashboard (3 Cards: Tasks, Start Recovery, Profile) */}
          <Stack.Screen
            name="MainTabs"
            component={DashboardScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="FollowUps"
            component={StaffFollowUpsScreen}
            options={{ headerShown: false }}
          />

          {/* Complete Tasks Management Module */}
          <Stack.Screen
            name="Tasks"
            component={TasksScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="StaffAdminTaskDetails"
            component={StaffAdminTaskDetailsScreen}
            options={{ headerShown: false }}
          />

          {/* Recovery Workflow: Transport Selection & Evidence */}
          <Stack.Screen
            name="StartRecovery"
            component={StartRecoveryScreen}
            options={{
              title: 'Start Recovery',
              headerBackTitle: 'Dashboard',
              headerTintColor: '#0F172A',
            }}
          />

          {/* Live GPS Tracking (Active Recovery) */}
          <Stack.Screen
            name="ActiveRecovery"
            component={ActiveRecoveryScreen}
            options={{
              title: 'Recovery in Progress',
              headerBackVisible: false,
              gestureEnabled: false,
              headerTintColor: '#0F172A',
            }}
          />

          {/* Stop Recovery & Completion Form */}
          <Stack.Screen
            name="Complete"
            component={CompleteScreen}
            options={{
              title: 'Complete Recovery',
              headerBackVisible: false,
              gestureEnabled: false,
              headerTintColor: '#0F172A',
            }}
          />

          {/* Profile & Recovery History */}
          <Stack.Screen
            name="Profile"
            component={ProfileScreen}
            options={{
              title: 'Agent Profile & History',
              headerTintColor: '#0F172A',
            }}
          />

          {/* Recoveries Per Day analytics */}
          <Stack.Screen
            name="RecoveriesPerDay"
            component={RecoveriesPerDayScreen}
            options={{
              title: 'Recoveries Per Day',
              headerTintColor: '#0F172A',
            }}
          />
        </Stack.Navigator>
      </NavigationContainer>
    </SafeAreaProvider>
  );
}
